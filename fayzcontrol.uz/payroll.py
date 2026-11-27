"""
Monthly payroll, counted on the server from the saved duty roster.

The HR page used to work pay out in the browser from a rota it rebuilt on
every page load (so a shift HR changed by hand was gone after a refresh and
was never paid), and it added figures nobody had entered: 2 600 000 of
"inpatient bonus" for every doctor, a detox bonus of six procedures, and a
payslip that always said August 2026 and "paid". Each computer could show a
different total for the same person.

Pay is now base salary plus the shifts saved in data/duty_schedule.json
(the roster on the Duty page) times the listed duty tariffs. A day the roster
only suggests is not saved and earns nothing until HR saves it.
"""

import calendar
import re

# Uzbek personal income tax and the employee pension contribution, as the HR
# page has always deducted them.
INCOME_TAX_RATE = 0.12
PENSION_RATE = 0.001

# Roster field holding the staff id -> field holding the name -> tariff key.
DUTY_POSTS = (
    ('doctor_night_id', 'doctor_night', 'doctor_night'),
    ('nurse_primary_id', 'nurse_primary', 'nurse_24h'),
    # The HR rota's second-floor nurse ("2-Q").
    ('nurse_secondary_id', 'nurse_secondary', 'nurse_24h'),
    ('sanitar_primary_id', 'sanitar_primary', 'sanitar_24h'),
    # sanitar_secondary is the reserve ("Zaxira") on the Duty page, not a
    # worked shift, so it is not paid.
)

MONTH_RE = re.compile(r'^\d{4}-(0[1-9]|1[0-2])$')


def _norm_name(name):
    name = re.sub(r'^\s*dr\.?\s+', '', str(name or ''), flags=re.I)
    # G'aniyeva, Gʻaniyeva and G‘aniyeva are one person.
    name = re.sub(r"['`ʻʼ‘’]", '', name)
    return ' '.join(name.lower().split())


def same_person(staff_name, roster_name):
    a, b = _norm_name(staff_name), _norm_name(roster_name)
    if not a or not b:
        return True
    if a == b:
        return True
    ta, tb = set(a.split()), set(b.split())
    # Exact token-set match handles "First Last" vs "Last First"; subset match
    # requires at least 2 tokens (e.g. "First Last" inside "First Last Patronymic")
    # so a single surname never ambiguously matches multiple relatives.
    if ta == tb:
        return True
    if (len(ta) >= 2 and ta.issubset(tb)) or (len(tb) >= 2 and tb.issubset(ta)):
        return True
    return False


def build_payroll(month, staff_rows, shifts, tariffs, bonuses=None):
    """
    Payroll for one month ('YYYY-MM').

    staff_rows: dicts with id, full_name, role, salary_base, is_active.
    shifts: roster days (only saved days; the file holds nothing else).
    tariffs: {'doctor_night': n, 'nurse_24h': n, 'sanitar_24h': n}.
    bonuses: dict of {staff_id: bonus_amount} for referral commissions.
    """
    if bonuses is None:
        bonuses = {}
    year, mon = int(month[:4]), int(month[5:7])
    # Deduplicate by shift date (last entry wins) so duplicate roster dates are never double-paid.
    shifts_by_date = {}
    for s in shifts:
        if isinstance(s, dict):
            d = str(s.get('date') or '').strip()
            if d.startswith(month + '-'):
                shifts_by_date[d] = s
    month_shifts = list(shifts_by_date.values())

    by_id = {str(r['id']): r for r in staff_rows}
    counts = {}
    unlinked = {}
    mismatched = {}
    for sh in month_shifts:
        for id_field, name_field, tariff_key in DUTY_POSTS:
            sid = str(sh.get(id_field) or '').strip()
            name = str(sh.get(name_field) or '').strip()
            if not sid and not name:
                continue
            row = by_id.get(sid) if sid else None
            if row is None:
                key = (sid, name, tariff_key)
                unlinked[key] = unlinked.get(key, 0) + 1
                continue
            if not same_person(row.get('full_name'), name):
                key = (sid, name)
                mismatched[key] = mismatched.get(key, 0) + 1
                continue
            per = counts.setdefault(sid, {})
            per[tariff_key] = per.get(tariff_key, 0) + 1

    lines = []
    totals = {'base': 0.0, 'duty': 0.0, 'bonus': 0.0, 'gross': 0.0, 'deductions': 0.0, 'net': 0.0}
    for row in staff_rows:
        sid = str(row['id'])
        duty_counts = counts.get(sid, {})
        bonus = round(float(bonuses.get(sid) or 0.0), 2)
        active = bool(int(row.get('is_active') if row.get('is_active') is not None else 1))
        if not active and not duty_counts and not bonus:
            continue
        # Inactive/terminated staff receive only earned trailing shifts/bonuses, never full monthly base salary.
        base = round(float(row.get('salary_base') or 0), 2) if active else 0.0
        duty_pay = round(sum(float(tariffs.get(k) or 0) * n for k, n in duty_counts.items()), 2)
        gross = round(base + duty_pay + bonus, 2)
        income_tax = round(gross * INCOME_TAX_RATE)
        pension = round(gross * PENSION_RATE)
        net = round(gross - income_tax - pension, 2)
        lines.append({
            'staff_id': sid,
            'full_name': row.get('full_name') or '',
            'role': row.get('role') or '',
            'is_active': active,
            'base_salary': base,
            'duty_counts': duty_counts,
            'duty_shifts': sum(duty_counts.values()),
            'duty_pay': duty_pay,
            'bonus': bonus,
            'gross': gross,
            'income_tax': income_tax,
            'pension': pension,
            'deductions': income_tax + pension,
            'net': net,
        })
        totals['base'] = round(totals['base'] + base, 2)
        totals['duty'] = round(totals['duty'] + duty_pay, 2)
        totals['bonus'] = round(totals['bonus'] + bonus, 2)
        totals['gross'] = round(totals['gross'] + gross, 2)
        totals['deductions'] = round(totals['deductions'] + income_tax + pension, 2)
        totals['net'] = round(totals['net'] + net, 2)

    return {
        'month': month,
        'days_in_month': calendar.monthrange(year, mon)[1],
        'saved_days': len({s.get('date') for s in month_shifts}),
        'tariffs': dict(tariffs),
        'rates': {'income_tax': INCOME_TAX_RATE, 'pension': PENSION_RATE},
        'staff': lines,
        'totals': totals,
        'unlinked_shifts': [
            {'staff_id': k[0], 'name': k[1], 'tariff': k[2], 'shifts': n}
            for k, n in sorted(unlinked.items())
        ],
        'name_mismatches': [
            {'staff_id': k[0], 'staff_name': by_id[k[0]].get('full_name') or '',
             'roster_name': k[1], 'shifts': n}
            for k, n in sorted(mismatched.items())
        ],
    }
