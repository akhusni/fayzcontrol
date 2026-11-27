"""
Fayz Medical House / Fayz Control — Unified Enterprise MySQL 8.0 Engine
Native MySQL 8.0 connection with transparent parameter translation (? to %s) and dual-access DictRows.
"""

import os
import sys
import json
import re
import traceback
import decimal as _dec
import datetime as _dt


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(BASE_DIR, 'db_config.json')

if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

# Try importing pymysql
try:
    import pymysql
    import pymysql.cursors
    HAS_PYMYSQL = True
except ImportError:
    HAS_PYMYSQL = False

# Default Configuration (Pure MySQL 8.0)
#
# This used to carry the production server's host AND its password, which meant
# a machine with no db_config.json — or one where the file was deleted, renamed
# or failed to parse — silently connected to live patient data instead of
# failing. The default is now a local database with no password, so a missing
# config can only ever reach localhost. Real credentials belong in
# db_config.json (gitignored; see db_config.example.json) or in the
# DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME environment variables.
DEFAULT_CONFIG = {
    "db_type": "mysql",
    "host": "127.0.0.1",
    "port": 3306,
    "user": "fayzhouse",
    "password": "",
    "database": "fayzhouse"
}

def load_config():
    config = dict(DEFAULT_CONFIG)
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, 'r', encoding='utf-8') as f:
                saved = json.load(f)
                config.update(saved)
        except Exception as e:
            print(f"[!] Warning reading db_config.json: {e}")
    
    # Environment variables override config
    if os.environ.get('DB_TYPE'):
        config['db_type'] = os.environ.get('DB_TYPE')
    if os.environ.get('DB_HOST'):
        config['host'] = os.environ.get('DB_HOST')
    if os.environ.get('DB_USER'):
        config['user'] = os.environ.get('DB_USER')
    if os.environ.get('DB_PASSWORD'):
        config['password'] = os.environ.get('DB_PASSWORD')
    if os.environ.get('DB_NAME'):
        config['database'] = os.environ.get('DB_NAME')
    if os.environ.get('DB_PORT'):
        try: config['port'] = int(os.environ.get('DB_PORT'))
        except ValueError: pass

    return config

def save_config(config):
    try:
        with open(CONFIG_PATH, 'w', encoding='utf-8') as f:
            json.dump(config, f, indent=2)
    except Exception as e:
        print(f"[!] Error saving db_config.json: {e}")

def normalize_db_val(v):
    if isinstance(v, _dec.Decimal):
        return float(v)
    if isinstance(v, _dt.datetime):
        return v.strftime('%Y-%m-%d %H:%M:%S')
    if isinstance(v, _dt.date):
        return v.strftime('%Y-%m-%d')
    if isinstance(v, _dt.time):
        return v.strftime('%H:%M:%S')
    if isinstance(v, _dt.timedelta):
        return str(v)
    return v


class DictRow(dict):
    """
    Dual-access dictionary row compatible with both dict['col'] and tuple row[0].
    Normalizes MySQL types (Decimal, date, datetime) to standard Python primitives
    so application code and JSON serializers experience seamless execution.
    """
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        for k, v in list(self.items()):
            self[k] = normalize_db_val(v)
        self._vals = list(self.values())

    def __getitem__(self, item):
        if isinstance(item, int):
            return self._vals[item]
        return super().__getitem__(item)

    def get(self, key, default=None):
        return super().get(key, default)

class MySQLCursorWrapper:
    def __init__(self, cursor):
        self._cur = cursor

    @property
    def lastrowid(self):
        return self._cur.lastrowid

    @property
    def rowcount(self):
        return self._cur.rowcount

    def _convert_sql(self, sql):
        converted_sql = sql.replace('?', '%s')
        # Transparent function translation for standard datetime and inserts.
        # Preserve relative day modifiers like DATE('now', '-7 days') instead of silently dropping them.
        def _repl_date_now(m):
            mod = (m.group(1) or '').strip().lower()
            if not mod or mod == 'localtime':
                return 'CURDATE()'
            dm = re.match(r'^([+-]?\d+)\s+days?$', mod)
            if dm:
                n = int(dm.group(1))
                return f"DATE_ADD(CURDATE(), INTERVAL {n} DAY)" if n >= 0 else f"DATE_SUB(CURDATE(), INTERVAL {abs(n)} DAY)"
            return 'CURDATE()'
        converted_sql = re.sub(
            r"\bDATE\(\s*['\"]now['\"]\s*(?:,\s*['\"]([^'\"]+)['\"]\s*)?\)",
            _repl_date_now, converted_sql, flags=re.IGNORECASE
        )
        converted_sql = re.sub(r"\bDATETIME\(\s*['\"]now['\"]\s*(?:,\s*['\"]localtime['\"]\s*)?\)", 'NOW()', converted_sql, flags=re.IGNORECASE)
        converted_sql = re.sub(r'\bINSERT\s+OR\s+IGNORE\b', 'INSERT IGNORE', converted_sql, flags=re.IGNORECASE)
        converted_sql = re.sub(r'\bINSERT\s+OR\s+REPLACE\b', 'REPLACE', converted_sql, flags=re.IGNORECASE)
        if 'ON CONFLICT' in converted_sql.upper():
            converted_sql = re.sub(r'ON\s+CONFLICT\s*\([^\)]+\)\s+DO\s+UPDATE\s+SET', 'ON DUPLICATE KEY UPDATE', converted_sql, flags=re.IGNORECASE)
            converted_sql = re.sub(r'\bexcluded\.([a-zA-Z0-9_]+)', r'VALUES(\1)', converted_sql, flags=re.IGNORECASE)
        if re.search(r'PRAGMA\s+foreign_keys\s*=\s*OFF', converted_sql, re.IGNORECASE):
            return "SET FOREIGN_KEY_CHECKS = 0"
        if re.search(r'PRAGMA\s+foreign_keys\s*=\s*ON', converted_sql, re.IGNORECASE):
            return "SET FOREIGN_KEY_CHECKS = 1"
        return converted_sql


    def execute(self, sql, params=None):
        converted_sql = self._convert_sql(sql)
        if params is not None:
            if isinstance(params, (list, tuple)):
                return self._cur.execute(converted_sql, params)
            elif isinstance(params, dict):
                return self._cur.execute(converted_sql, params)
            else:
                return self._cur.execute(converted_sql, (params,))
        return self._cur.execute(converted_sql)

    def executemany(self, sql, seq_of_params):
        converted_sql = self._convert_sql(sql)
        return self._cur.executemany(converted_sql, seq_of_params)

    def fetchone(self):
        r = self._cur.fetchone()
        return DictRow(r) if r is not None else None

    def fetchall(self):
        rows = self._cur.fetchall()
        return [DictRow(r) for r in rows]

    def fetchmany(self, size=None):
        rows = self._cur.fetchmany(size)
        return [DictRow(r) for r in rows]

    def close(self):
        self._cur.close()

class MySQLConnectionWrapper:
    def __init__(self, conn):
        self._conn = conn

    def cursor(self):
        return MySQLCursorWrapper(self._conn.cursor(pymysql.cursors.DictCursor))

    def execute(self, sql, params=None):
        cur = self.cursor()
        cur.execute(sql, params)
        return cur

    def commit(self):
        self._conn.commit()

    def rollback(self):
        self._conn.rollback()

    def close(self):
        if self._conn:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None

    def executescript(self, sql_script):
        # Execute multiple statements
        cur = self._conn.cursor()
        statements = sql_script.split(';')
        for stmt in statements:
            stmt = stmt.strip()
            if stmt:
                try:
                    cur.execute(stmt)
                except Exception as e:
                    print(f"[!] Warning in executescript: {e}")
        self._conn.commit()
        cur.close()

def get_mysql_connection(config):
    if not HAS_PYMYSQL:
        raise ImportError("pymysql is not installed.")
    kwargs = {
        'user': config.get('user', 'root'),
        'password': config.get('password', ''),
        'database': config.get('database', 'fayzcontrol_db'),
        'charset': 'utf8mb4',
        'connect_timeout': 5,
        'autocommit': False
    }
    sock = config.get('unix_socket')
    if sock and os.path.exists(sock):
        kwargs['unix_socket'] = sock
    elif os.path.exists('/var/lib/mysql/mysql.sock'):
        kwargs['unix_socket'] = '/var/lib/mysql/mysql.sock'
    else:
        kwargs['host'] = config.get('host', '127.0.0.1')
        kwargs['port'] = int(config.get('port', 3306))
    conn = pymysql.connect(**kwargs)
    return MySQLConnectionWrapper(conn)

_ACTIVE_ENGINE = 'mysql'

def get_db():
    """
    Primary database connection factory for the entire hospital management system.
    Connects strictly to MySQL 8.0.
    """
    global _ACTIVE_ENGINE
    config = load_config()
    try:
        conn = get_mysql_connection(config)
        _ACTIVE_ENGINE = 'mysql'
        return conn
    except Exception as err:
        _ACTIVE_ENGINE = None
        print(f"[!] FATAL: Failed to connect to MySQL ({config.get('user')}@{config.get('host')}:{config.get('port')}/{config.get('database')}): {err}")
        raise ConnectionError(f"MySQL connection failed: {err}")

def get_active_engine():
    return 'mysql'

def is_duplicate_key_error(err):
    """
    True when an exception is a MySQL duplicate-key violation (errno 1062).
    Used to retry generated primary keys that collided instead of failing the
    whole operation. InnoDB does not abort the surrounding transaction on 1062,
    so a retry inside the same transaction is safe.
    """
    code = None
    args = getattr(err, 'args', None)
    if args:
        code = args[0]
    if code == 1062:
        return True
    return 'Duplicate entry' in str(err)

def test_mysql_connection(host, port, user, password, database):
    """
    Test a MySQL connection with specific parameters and return (success, message).
    """
    if not HAS_PYMYSQL:
        return False, "PyMySQL package is not installed."
    try:
        conn = pymysql.connect(
            host=host,
            port=int(port),
            user=user,
            password=password,
            database=database,
            charset='utf8mb4',
            connect_timeout=5
        )
        with conn.cursor() as cur:
            cur.execute("SELECT VERSION(), DATABASE(), USER();")
            ver, db, usr = cur.fetchone()
        conn.close()
        return True, f"Connected to MySQL {ver} | DB: {db} | User: {usr}"
    except Exception as e:
        return False, str(e)


# =============================================================================
# TRANSACTIONAL CLINICAL & FINANCIAL WORKFLOW SERVICES (SEPARATION OF CONCERNS)
# =============================================================================

from datetime import datetime, date, timedelta

# Programmes sold as exclusive use of the whole room. The tariff (1.1M/day
# against 720k for a shared bed) is the price of the second bed staying empty,
# so the partner bed must be held even though nobody is lying in it.
FULL_ROOM_PROGRAMS = (
    'statsionar_full_room',
    'statsionar_full_room_1100k',
    'statsionar_full_room_1200k',
    'statsionar_full_room_1300k',
    'statsionar_full_room_1600k',
    'statsionar_vip_1',
    'statsionar_vip_1000k',
)


def _row_get(row, key, index):
    """Read one column whether the cursor yields dicts or tuples."""
    if isinstance(row, dict) or hasattr(row, 'keys'):
        return row[key]
    return row[index]


def is_full_room_program(program_type):
    p = str(program_type or '').strip().lower()
    return (p in FULL_ROOM_PROGRAMS or 
            'full_room' in p or 
            'butun xona' in p or 
            'vip solo' in p or 
            'solo' in p)


def find_booking_conflict(cur, bed_id, start_date, end_date, program_type=None,
                          exclude_admission_id=None):
    """
    Decide whether [start_date, end_date) may be booked on bed_id.

    Returns None when the dates are free, or a ready-to-show Uzbek message
    naming the bed and the dates that clash.

    Two rules, kept together because they are one question ("can this patient
    have this bed on these dates?") and were previously answered in two places
    that had already drifted apart:

    1. The bed itself must be free. The interval is half-open, matching how
       the stay is billed: total_days is DATEDIFF(end, start), so the last
       date is the day the patient leaves and is not a night in the bed. A
       stay ending on the 8th and one starting on the 8th do not overlap, and
       refusing that turnover made the booking board disagree with the server.
       A stay is never shorter than one night, mirroring the GREATEST(1, ...)
       in the total_days column, so a same-day admission still holds the bed.

    2. A room sold whole is held whole. Either the incoming stay claims the
       room, or a stay already in it does; in both cases no second patient may
       take any bed of that room. Without this the clinic could bill a patient
       1.1M/day for a private room and then put a stranger in the other bed.
    """
    cur.execute("SELECT room_id, bed_code FROM beds WHERE id = ?", (bed_id,))
    bed_row = cur.fetchone()
    if not bed_row:
        return f"O'rin ({bed_id}) topilmadi."
    room_id = _row_get(bed_row, 'room_id', 0)
    bed_code = _row_get(bed_row, 'bed_code', 1)

    # One query for the whole room: the bed's own clashes and its room-mates'
    # arrive together, and the caller cannot forget the second half.
    sql = """
        SELECT a.id, a.bed_id, a.program_type, a.start_date,
               COALESCE(a.actual_end_date, a.planned_end_date) AS end_date,
               b.bed_code, p.full_name AS patient_name
        FROM admissions a
        JOIN beds b ON a.bed_id = b.id
        JOIN patients p ON a.patient_id = p.id
        WHERE b.room_id = ?
          AND a.status = 'active'
          AND ? < GREATEST(COALESCE(a.actual_end_date, a.planned_end_date),
                           DATE_ADD(a.start_date, INTERVAL 1 DAY))
          AND ? > a.start_date
    """
    # Clamp incoming stay to at least one night, matching the existing-stay clamp
    # above so a same-day booking (start_date == end_date) cannot bypass conflict
    # or whole-room exclusive locks.
    eff_start = str(start_date)[:10]
    eff_end = str(end_date)[:10]
    try:
        ds = datetime.strptime(eff_start, '%Y-%m-%d').date()
        de = datetime.strptime(eff_end, '%Y-%m-%d').date()
        if de <= ds:
            eff_end = (ds + timedelta(days=1)).isoformat()
    except Exception:
        pass
    params = [room_id, eff_start, eff_end]
    if exclude_admission_id:
        sql += " AND a.id != ?"
        params.append(exclude_admission_id)

    cur.execute(sql, tuple(params))
    clashes = cur.fetchall()
    if not clashes:
        return None

    incoming_is_full_room = is_full_room_program(program_type)

    for row in clashes:
        other_bed = _row_get(row, 'bed_id', 1)
        if str(other_bed) == str(bed_id):
            return (f"Tanlangan o'rinda ({bed_code}) ko'rsatilgan sanalarda "
                    f"faol bemor mavjud!")

    # Nothing on this bed, so any remaining clash is a room-mate. It only
    # matters when one side of it has bought the room outright.
    for row in clashes:
        other_full_room = is_full_room_program(_row_get(row, 'program_type', 2))
        if not (incoming_is_full_room or other_full_room):
            continue
        other_code = _row_get(row, 'bed_code', 5)
        other_name = _row_get(row, 'patient_name', 6)
        if incoming_is_full_room:
            return (f"Butun xona buyurtmasi: shu xonadagi {other_code} o'rnida "
                    f"ko'rsatilgan sanalarda faol bemor bor ({other_name}).")
        return (f"Bu xona ko'rsatilgan sanalarda butun xona sifatida band "
                f"({other_code}, {other_name}) — ikkinchi o'rin berilmaydi.")

    return None


def admit_patient(conn, patient_id, bed_id, attending_doctor_id, program_type,
                  start_date, planned_end_date, daily_price, admission_notes=None):
    """
    Atomic patient admission:
    1. Fetches human-readable bed_code
    2. Validates against concurrent double-booking on target bed
    3. Creates admission record
    4. Initializes empty invoice container
    5. Creates first bed stay segment in invoice_items with boundary dates
    6. Triggers rebalance the invoice atomically
    """
    try:
        cur = conn.cursor()
        # Admission ids are second-resolution timestamps, so two admissions registered
        # in the same second used to collide on the primary key and one was lost.
        # The first candidate keeps the original ADM-YYYYMMDDHHMMSS format; a numeric
        # suffix is only appended when that exact id is already taken.
        adm_stamp = datetime.now().strftime('%Y%m%d%H%M%S')
        adm_id = f"ADM-{adm_stamp}"
        inv_id = f"INV-{adm_id}"

        # 0. Fetch human-readable bed code & verify operational status
        cur.execute("SELECT bed_code, status FROM beds WHERE id = ?", (bed_id,))
        b_row = cur.fetchone()
        bed_code = (b_row['bed_code'] if isinstance(b_row, dict) or hasattr(b_row, 'keys') else b_row[0]) if b_row else bed_id
        b_status = (b_row['status'] if isinstance(b_row, dict) or hasattr(b_row, 'keys') else b_row[1]) if b_row else 'operational'

        if b_status in ('cleaning', 'maintenance', 'out_of_service'):
            return False, f"O'rin ({bed_code}) hozirda band yoki tozalash/ta'mirlash holatida ({b_status})!"

        # 0.0 Validate date ordering before locking or booking
        try:
            d_start = datetime.strptime(str(start_date)[:10], '%Y-%m-%d').date()
            d_end = datetime.strptime(str(planned_end_date)[:10], '%Y-%m-%d').date()
        except Exception:
            return False, "Yotqizish yoki chiqish sanasi noto'g'ri formatda (YYYY-MM-DD)."
        if d_end < d_start:
            return False, "Rejalashtirilgan chiqish sanasi kirish sanasidan oldin bo'lishi mumkin emas."

        # 0.1 Concurrent Double-Booking Race Condition Guard.
        # The bed's own dates and the whole-room rule are one question, so they
        # are asked in one place — see find_booking_conflict.
        conflict = find_booking_conflict(cur, bed_id, start_date, planned_end_date,
                                         program_type=program_type)
        if conflict:
            return False, conflict

        # 1. Insert Admission (retrying only the id on a same-second collision)
        for attempt in range(100):
            candidate = f"ADM-{adm_stamp}" if attempt == 0 else f"ADM-{adm_stamp}-{attempt}"
            try:
                cur.execute("""
                    INSERT INTO admissions (
                        id, patient_id, bed_id, attending_doctor_id, program_type,
                        start_date, planned_end_date, daily_price, status, admission_notes
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
                """, (candidate, patient_id, bed_id, attending_doctor_id, program_type,
                      start_date, planned_end_date, daily_price, admission_notes))
                adm_id = candidate
                inv_id = f"INV-{adm_id}"
                break
            except Exception as e_dup:
                if is_duplicate_key_error(e_dup):
                    continue
                raise
        else:
            return False, "Admission ID generatsiyasi muvaffaqiyatsiz (100 urinish)."

        # 2. Insert Invoice Container
        cur.execute("""
            INSERT INTO invoices (
                id, admission_id, total_billed, discount_amount, net_amount,
                total_paid, balance_due, payment_status
            ) VALUES (?, ?, 0.00, 0.00, 0.00, 0.00, 0.00, 'unpaid')
        """, (inv_id, adm_id))

        # 3. Calculate initial days
        d_start = datetime.strptime(str(start_date), '%Y-%m-%d').date()
        d_end = datetime.strptime(str(planned_end_date), '%Y-%m-%d').date()
        stay_days = max(1, (d_end - d_start).days)

        # 4. Insert Initial Bed Stay Line Item with human-readable bed code
        cur.execute("""
            INSERT INTO invoice_items (
                invoice_id, service_name, quantity, unit_price, item_type,
                service_start_date, service_end_date, bed_id
            ) VALUES (?, ?, ?, ?, 'bed_stay', ?, ?, ?)
        """, (inv_id, f"Statsionar yotoq: {bed_code} (Boshlang'ich segment)",
              stay_days, daily_price, start_date, planned_end_date, bed_id))

        # 5. Update patient status
        cur.execute("UPDATE patients SET status = 'active' WHERE id = ?", (patient_id,))

        conn.commit()
        return True, {"admission_id": adm_id, "invoice_id": inv_id, "days": stay_days, "bed_code": bed_code}
    except Exception as e:
        conn.rollback()
        return False, str(e)


def transfer_patient_bed(conn, admission_id, new_bed_id, transfer_date, transfer_reason=None, performed_by_staff_id=None,
                         new_daily_price=None):
    """
    Atomic bed transfer and segmented billing (Dialect-agnostic):
    1. Validates destination bed against concurrent overlapping admissions.
    2. Handles same-day room switches without double-tariff inflation.
    3. Clamps previous segment to elapsed days from service_start_date to transfer_date.
    4. Opens new segment from transfer_date to planned_end_date.
    5. Sets previous bed to 'cleaning' status for clinical sanitation.
    6. Records entry in bed_transfers and updates admission.

    Returns (False, message) for every refusal the staff should read; the
    message is ready-to-show Uzbek. Any other failure is rolled back and
    re-raised, so the route's generic 500 handler logs the traceback instead
    of handing a raw database error (table names, SQL) to the browser.
    """
    try:
        cur = conn.cursor()
        try:
            t_date = datetime.strptime(str(transfer_date), '%Y-%m-%d').date()
        except ValueError:
            return False, "Ko'chirish sanasi noto'g'ri (YYYY-MM-DD ko'rinishida bo'lishi kerak)."

        # 1. Fetch admission & old bed info
        cur.execute("SELECT patient_id, bed_id, start_date, planned_end_date, actual_end_date, program_type, status, daily_price FROM admissions WHERE id = ?", (admission_id,))
        adm = cur.fetchone()
        if not adm:
            return False, f"Yotqizish ({admission_id}) topilmadi."
        adm_program = _row_get(adm, 'program_type', 5)

        # Only a patient who is in the bed now can be moved. A discharged or
        # cancelled stay used to be "transferred" anyway: its closed invoice
        # gained a fresh bed-stay line, so a patient who had already left was
        # billed again, and the bed they never used was put into cleaning.
        adm_status = _row_get(adm, 'status', 6)
        if adm_status != 'active':
            return False, ("Faqat faol yotqizilgan bemorni boshqa karavotga ko'chirish mumkin "
                           f"(holati: {adm_status}).")

        # The stay keeps the price agreed at admission (whole-room tariff,
        # discount or any custom rate). Previously the remainder of the stay
        # was re-priced at the destination bed's default_daily_rate, so a
        # 1 100 000 whole-room or a discounted stay was silently re-billed at
        # 720 000 after a move. Decided with the PO (2026-10-08): the agreed
        # price stays unless staff type a new one on the transfer form
        # (new_daily_price), which then applies from the move date.
        agreed_rate = _row_get(adm, 'daily_price', 7)
        if new_daily_price is not None:
            agreed_rate = new_daily_price

        old_start = datetime.strptime(str(_row_get(adm, 'start_date', 2)), '%Y-%m-%d').date()

        old_bed_id = adm['bed_id'] if isinstance(adm, dict) or hasattr(adm, 'keys') else adm[1]
        raw_end = adm['actual_end_date'] if isinstance(adm, dict) or hasattr(adm, 'keys') else adm[4]
        if not raw_end:
            raw_end = adm['planned_end_date'] if isinstance(adm, dict) or hasattr(adm, 'keys') else adm[3]
        d_end = datetime.strptime(str(raw_end), '%Y-%m-%d').date()

        # A move dated before arrival or on/after the leaving day has no
        # nights left to bill: the segment maths below would clamp it to one
        # extra night and add it to the invoice. A same-day stay still holds
        # one night (as in find_booking_conflict), so it may move that day.
        if t_date < old_start or t_date >= max(d_end, old_start + timedelta(days=1)):
            return False, (f"Ko'chirish sanasi yotqizish muddati ichida bo'lishi kerak "
                           f"({old_start.isoformat()} — {d_end.isoformat()}, oxirgi kun kirmaydi).")

        if str(new_bed_id) == str(old_bed_id):
            return False, "Bemor allaqachon shu karavotda."

        # 2. Fetch new bed code & status (its default rate is no longer used,
        # see agreed_rate above)
        cur.execute("SELECT bed_code, default_daily_rate, status FROM beds WHERE id = ?", (new_bed_id,))
        new_bed = cur.fetchone()
        if not new_bed:
            return False, f"Ko'chiriladigan karavot ({new_bed_id}) topilmadi."
        new_code = new_bed['bed_code'] if isinstance(new_bed, dict) or hasattr(new_bed, 'keys') else new_bed[0]
        new_rate = agreed_rate
        new_status = new_bed['status'] if isinstance(new_bed, dict) or hasattr(new_bed, 'keys') else new_bed[2]

        if new_status in ('cleaning', 'maintenance', 'out_of_service'):
            return False, f"Ko'chirilayotgan o'rin ({new_code}) hozirda band yoki tozalash/ta'mirlash holatida ({new_status})!"

        # 2.1 Concurrent Overlap Check on Target Bed.
        # The same rule as admission, asked through the same helper: the stay
        # being moved runs from transfer_date to raw_end, and it carries its
        # programme with it, so a whole-room booking stays whole after a move.
        conflict = find_booking_conflict(cur, new_bed_id, transfer_date, str(raw_end),
                                         program_type=adm_program,
                                         exclude_admission_id=admission_id)
        if conflict:
            return False, conflict

        inv_id = f"INV-{admission_id}"

        # 3. Locate active prior bed_stay segment
        cur.execute("""
            SELECT id, service_name, service_start_date, unit_price FROM invoice_items 
            WHERE invoice_id = ? AND item_type = 'bed_stay' AND bed_id = ?
            ORDER BY id DESC LIMIT 1
        """, (inv_id, old_bed_id))
        old_item = cur.fetchone()

        elapsed_days = 0
        remaining_days = max(1, (d_end - t_date).days)

        if old_item:
            item_id = old_item['id'] if isinstance(old_item, dict) or hasattr(old_item, 'keys') else old_item[0]
            orig_name = old_item['service_name'] if isinstance(old_item, dict) or hasattr(old_item, 'keys') else old_item[1]
            raw_prev_start = old_item['service_start_date'] if isinstance(old_item, dict) or hasattr(old_item, 'keys') else old_item[2]
            d_prev_start = datetime.strptime(str(raw_prev_start)[:10], '%Y-%m-%d').date()

            if t_date < d_prev_start:
                return False, (f"Ko'chirish sanasi ({transfer_date}) oxirgi palata segmenti boshlanishidan "
                               f"({d_prev_start.isoformat()}) oldin bo'lishi mumkin emas.")

            # Same-day room switch: avoid 1+5=6 inflation when transferred on the arrival date
            if t_date == d_prev_start:
                cur.execute("""
                    UPDATE invoice_items 
                    SET bed_id = ?, unit_price = ?, service_name = ?
                    WHERE id = ?
                """, (new_bed_id, new_rate, f"Statsionar yotoq: {new_code} (Ko'chirildi)", item_id))
                elapsed_days = 0
            else:
                elapsed_days = max(1, (t_date - d_prev_start).days)
                updated_name = f"{orig_name} (Ko'chirildi: {transfer_date})"
                cur.execute("""
                    UPDATE invoice_items 
                    SET service_end_date = ?,
                        quantity = ?,
                        service_name = ?
                    WHERE id = ?
                """, (transfer_date, elapsed_days, updated_name, item_id))

                # Insert New Tariff Segment for remaining duration
                cur.execute("""
                    INSERT INTO invoice_items (
                        invoice_id, service_name, quantity, unit_price, item_type,
                        service_start_date, service_end_date, bed_id
                    ) VALUES (?, ?, ?, ?, 'bed_stay', ?, ?, ?)
                """, (inv_id, f"Statsionar yotoq: {new_code} (Yangi palata segmenti)",
                      remaining_days, new_rate, transfer_date, str(raw_end), new_bed_id))
        else:
            # Fallback if no prior segment found
            cur.execute("""
                INSERT INTO invoice_items (
                    invoice_id, service_name, quantity, unit_price, item_type,
                    service_start_date, service_end_date, bed_id
                ) VALUES (?, ?, ?, ?, 'bed_stay', ?, ?, ?)
            """, (inv_id, f"Statsionar yotoq: {new_code} (Yangi palata segmenti)",
                  remaining_days, new_rate, transfer_date, str(raw_end), new_bed_id))

        # 4. Sanitation: set departed bed to cleaning status
        cur.execute("UPDATE beds SET status = 'cleaning', updated_at = CURRENT_TIMESTAMP WHERE id = ?", (old_bed_id,))

        # 5. Record Bed Transfer audit log
        cur.execute("""
            INSERT INTO bed_transfers (admission_id, from_bed_id, to_bed_id, transfer_date, transfer_reason, performed_by_staff_id)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (admission_id, old_bed_id, new_bed_id, transfer_date, transfer_reason, performed_by_staff_id))

        # 6. Update admission pointer and rate
        cur.execute("""
            UPDATE admissions 
            SET bed_id = ?, daily_price = ?, updated_at = CURRENT_TIMESTAMP 
            WHERE id = ?
        """, (new_bed_id, new_rate, admission_id))

        conn.commit()
        return True, {"old_bed_days": elapsed_days, "new_bed_days": remaining_days, "new_rate": new_rate}
    except Exception:
        conn.rollback()
        raise


_patient_columns_checked = False


def ensure_patient_columns(conn):
    """
    Add patients.birth_date to a database created before it existed.

    Idempotent and cheap, so it can run on every start. The column is new
    because registration only ever stored a birth *year* -- and in practice
    not even that: the desk had no field for it, so every patient registered
    through reception was written as gender 'male', born 1990. A fabricated
    date of birth in a medical record is worse than an empty one, so both are
    now nullable and the desk is asked for them.
    """
    global _patient_columns_checked
    if _patient_columns_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT COUNT(*) AS n FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'patients'
              AND COLUMN_NAME = 'birth_date'
        """)
        row = cur.fetchone()
        have = (row['n'] if isinstance(row, dict) or hasattr(row, 'keys') else row[0])
        if not have:
            cur.execute("ALTER TABLE patients ADD COLUMN birth_date DATE NULL AFTER gender")
            # Anything already on file keeps its year; 1 January is a marker
            # that only the year was ever known, not a claim about the day.
            conn.commit()
        _patient_columns_checked = True
    except Exception as e:
        print(f"[!] Could not add patients.birth_date: {e}")


_requests_table_checked = False


def ensure_appointment_requests(conn):
    """
    Create appointment_requests on a database made before it existed.

    Enquiries from the public website used to POST straight at
    /api/reception/appointment. Once the API required authentication that
    endpoint answered 401 and the enquiry vanished with nothing recorded and
    nobody told. They land here instead, where the desk can see them; this is
    unverified input from the open internet, so it is kept out of the patients
    and appointments tables until someone accepts it.
    """
    global _requests_table_checked
    if _requests_table_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS appointment_requests (
                id VARCHAR(64) PRIMARY KEY,
                full_name VARCHAR(255) NOT NULL,
                phone VARCHAR(64) NOT NULL,
                preferred_date DATE,
                service_type VARCHAR(64),
                note TEXT,
                source VARCHAR(64) NOT NULL DEFAULT 'website',
                status VARCHAR(32) NOT NULL DEFAULT 'new'
                    CHECK(status IN ('new', 'accepted', 'rejected')),
                ip_address VARCHAR(64),
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                handled_by VARCHAR(64),
                handled_at DATETIME,
                patient_id VARCHAR(64),
                appointment_id VARCHAR(64),
                INDEX idx_request_status (status, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        conn.commit()
        _requests_table_checked = True
    except Exception as e:
        print(f"[!] Could not create appointment_requests: {e}")


_ward_round_checked = False


def ensure_ward_round_schema(conn):
    """
    One doctor's note per stay per day.

    doctor_daily_notes had no unique key, so the ward round could file two
    contradictory assessments of the same patient on the same morning and
    nothing would object. The round is a daily record; a doctor amending what
    they wrote an hour ago should replace it, not add to it.

    Idempotent, so it can run on every start.
    """
    global _ward_round_checked
    if _ward_round_checked:
        return
    try:
        cur = conn.cursor()
        # Ensure doctor_daily_notes has the 5 hemodynamic vital columns on older databases
        cur.execute("""
            SELECT COLUMN_NAME FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'doctor_daily_notes'
        """)
        existing_cols = {
            (r['COLUMN_NAME'] if isinstance(r, dict) or hasattr(r, 'keys') else r[0]).lower()
            for r in (cur.fetchall() or [])
        }
        vital_col_defs = (
            ('vital_bp_systolic', 'INT NULL'),
            ('vital_bp_diastolic', 'INT NULL'),
            ('vital_pulse', 'INT NULL'),
            ('vital_temp', 'DECIMAL(4,1) NULL'),
            ('vital_spo2', 'INT NULL'),
        )
        added_cols = []
        for col_name, col_ddl in vital_col_defs:
            if col_name not in existing_cols:
                cur.execute(f"ALTER TABLE doctor_daily_notes ADD COLUMN {col_name} {col_ddl}")
                added_cols.append(col_name)
        if added_cols:
            conn.commit()
            print(f"[✓] Added missing vital columns to doctor_daily_notes: {', '.join(added_cols)}")

        cur.execute("""
            SELECT COUNT(*) AS n FROM information_schema.STATISTICS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'doctor_daily_notes'
              AND INDEX_NAME = 'uq_admission_note_date'
        """)
        row = cur.fetchone()
        have = (row['n'] if isinstance(row, dict) or hasattr(row, 'keys') else row[0])
        if not have:
            # Collapse any duplicates a previous version could have written
            # before adding the constraint, keeping the most recent of each day.
            cur.execute("""
                DELETE n FROM doctor_daily_notes n
                JOIN (
                    SELECT admission_id, note_date, MAX(id) AS keep_id
                    FROM doctor_daily_notes
                    WHERE admission_id IS NOT NULL
                    GROUP BY admission_id, note_date
                    HAVING COUNT(*) > 1
                ) d ON n.admission_id = d.admission_id
                   AND n.note_date = d.note_date
                   AND n.id <> d.keep_id
            """)
            cur.execute("""
                ALTER TABLE doctor_daily_notes
                ADD UNIQUE KEY uq_admission_note_date (admission_id, note_date)
            """)
            conn.commit()
        _ward_round_checked = True
    except Exception as e:
        print(f"[!] Could not add the ward-round unique key: {e}")


APPOINTMENT_SERVICE_TYPES = ('outpatient', 'inpatient_consult', 'psychotherapy',
                             'home_visit', 'diagnostics', 'consultation')
_appointment_types_checked = False


def ensure_appointment_service_types(conn):
    """
    Let appointments.service_type accept 'consultation'.

    The schema file allows it, but databases created from an older schema
    still carry a CHECK without it, so every consultation booked at the desk
    failed with a 500 (MySQL 3819). Idempotent: the CHECK is only rewritten
    when a value is missing.
    """
    global _appointment_types_checked
    if _appointment_types_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT cc.CONSTRAINT_NAME, cc.CHECK_CLAUSE
            FROM information_schema.CHECK_CONSTRAINTS cc
            JOIN information_schema.TABLE_CONSTRAINTS tc
              ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
             AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
            WHERE tc.TABLE_NAME = 'appointments' AND tc.TABLE_SCHEMA = DATABASE()
        """)
        target = None
        for r in cur.fetchall() or []:
            clause = str(r['CHECK_CLAUSE'])
            if 'service_type' in clause:
                target = (r['CONSTRAINT_NAME'], clause)
                break
        if target is None or all(t in target[1] for t in APPOINTMENT_SERVICE_TYPES):
            _appointment_types_checked = True
            return
        allowed = ', '.join("'%s'" % t for t in APPOINTMENT_SERVICE_TYPES)
        cur.execute("ALTER TABLE appointments DROP CHECK %s" % target[0])
        cur.execute("ALTER TABLE appointments ADD CONSTRAINT %s CHECK (service_type IN (%s))"
                    % (target[0], allowed))
        conn.commit()
        _appointment_types_checked = True
        print("[✓] appointments.service_type now accepts 'consultation'.")
    except Exception as e:
        print(f"[!] Could not widen appointments.service_type: {e}")


STAFF_ROLES = (
    'admin', 'chief_doctor', 'doctor', 'nurse', 'receptionist', 'accountant',
    'pharmacist', 'ward_manager', 'hr_manager', 'kitchen_staff', 'sanitar',
)
_staff_roles_checked = False


def ensure_staff_roles(conn):
    """
    Let staff.role accept 'sanitar'.

    Sanitarkas work paid 24-hour duty shifts, but the role list had no place
    for them: they existed only as names in the duty roster file, so payroll
    could not pay them and an HR save filed one as 'admin'. Idempotent: the
    CHECK is only rewritten when a role is missing from it.
    """
    global _staff_roles_checked
    if _staff_roles_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT cc.CONSTRAINT_NAME, cc.CHECK_CLAUSE
            FROM information_schema.CHECK_CONSTRAINTS cc
            JOIN information_schema.TABLE_CONSTRAINTS tc
              ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
             AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
            WHERE tc.TABLE_NAME = 'staff' AND tc.TABLE_SCHEMA = DATABASE()
        """)
        target = None
        for r in cur.fetchall() or []:
            clause = str(r['CHECK_CLAUSE'])
            if '`role`' in clause or 'role in' in clause.lower():
                target = (r['CONSTRAINT_NAME'], clause)
                break
        # MySQL reports the values as _latin1\'admin\', so match bare names.
        if target is None or all(t in target[1] for t in STAFF_ROLES):
            _staff_roles_checked = True
            return
        allowed = ', '.join("'%s'" % t for t in STAFF_ROLES)
        cur.execute("ALTER TABLE staff DROP CHECK %s" % target[0])
        cur.execute("ALTER TABLE staff ADD CONSTRAINT %s CHECK (role IN (%s))"
                    % (target[0], allowed))
        conn.commit()
        _staff_roles_checked = True
        print("[✓] staff.role now accepts 'sanitar'.")
    except Exception as e:
        print(f"[!] Could not widen staff.role: {e}")


# Columns the HR form has always collected but the staff table had no place
# for. They lived only in the browser (and in the vendor's demo hr_db.json,
# which describes different people under the same ids), so a reload or a
# second computer lost them. All nullable: a value nobody entered stays empty.
STAFF_HR_COLUMNS = (
    ('hire_date', 'DATE NULL'),
    ('experience_years', 'SMALLINT NULL'),
    ('category', 'VARCHAR(64) NULL'),
    ('role_title_uz', 'VARCHAR(255) NULL'),
    ('department', 'VARCHAR(32) NULL'),
    ('assigned_floor', 'VARCHAR(8) NULL'),
    ('telegram', 'VARCHAR(64) NULL'),
    ('detox_procedure_fee', 'DECIMAL(14,2) NULL'),
    ('bls_cpr_certified', 'TINYINT(1) NULL'),
)
# The attendance form asks how late someone was; the table had no column.
ATTENDANCE_EXTRA_COLUMNS = (
    ('late_minutes', 'SMALLINT NULL'),
)
_staff_hr_columns_checked = False


def ensure_staff_hr_columns(conn):
    """
    Add the HR-only staff columns and staff_attendance.late_minutes to a
    database made before they existed. Idempotent: only missing columns are
    added, so it is cheap to run on every start.
    """
    global _staff_hr_columns_checked
    if _staff_hr_columns_checked:
        return
    try:
        cur = conn.cursor()
        for table, columns in (('staff', STAFF_HR_COLUMNS),
                               ('staff_attendance', ATTENDANCE_EXTRA_COLUMNS)):
            cur.execute("""
                SELECT COLUMN_NAME FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
            """, (table,))
            have = set()
            for r in cur.fetchall() or []:
                have.add(r['COLUMN_NAME'] if hasattr(r, 'keys') else r[0])
            for name, ddl in columns:
                if name not in have:
                    cur.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, name, ddl))
                    print(f"[✓] {table}.{name} added.")
        conn.commit()
        _staff_hr_columns_checked = True
    except Exception as e:
        print(f"[!] Could not add the HR staff columns: {e}")


# The ledger the accounting page, the Telegram report and the owner page read.
# Stays and desk visits (a consultation or an outpatient course) both appear;
# a visit has no bed, no daily price and no length, so those stay NULL rather
# than being filled with a guess.
FINANCIAL_LEDGER_VIEW_SQL = """
CREATE OR REPLACE VIEW v_financial_ledger AS
SELECT
    inv.id AS invoice_id,
    a.id AS admission_id,
    inv.appointment_id,
    COALESCE(a.patient_id, ap.patient_id) AS patient_id,
    p.patient_code,
    COALESCE(p.full_name, ap.patient_name) AS patient_name,
    COALESCE(p.phone, ap.patient_phone) AS patient_phone,
    p.referral_source,
    b.id AS bed_id,
    b.bed_code,
    r.room_number,
    r.floor_number,
    s.full_name AS doctor_name,
    COALESCE(a.program_type, (SELECT ii.service_name FROM invoice_items ii WHERE ii.invoice_id = inv.id LIMIT 1), ap.service_type) AS program_type,
    COALESCE(a.daily_price, (SELECT ii.unit_price FROM invoice_items ii WHERE ii.invoice_id = inv.id LIMIT 1)) AS daily_price,
    COALESCE(a.start_date, ap.appointment_date) AS start_date,
    COALESCE(a.actual_end_date, a.planned_end_date, (SELECT DATE_ADD(ap.appointment_date, INTERVAL CAST(ii.quantity AS SIGNED) DAY) FROM invoice_items ii WHERE ii.invoice_id = inv.id LIMIT 1)) AS end_date,
    COALESCE(a.total_days, (SELECT CAST(ii.quantity AS SIGNED) FROM invoice_items ii WHERE ii.invoice_id = inv.id LIMIT 1)) AS total_days,
    inv.total_billed,
    inv.discount_amount,
    inv.net_amount,
    inv.total_paid,
    inv.balance_due,
    inv.payment_status,
    COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = inv.id AND payment_method IN ('cash', 'cash_register')), 0.00) AS paid_cash,
    COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = inv.id AND payment_method = 'terminal'), 0.00) AS paid_terminal,
    COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = inv.id AND payment_method IN ('card_transfer', 'payme_click', 'bank_wire')), 0.00) AS paid_card_online,
    inv.created_at
FROM invoices inv
LEFT JOIN admissions a ON inv.admission_id = a.id
LEFT JOIN appointments ap ON inv.appointment_id = ap.id
LEFT JOIN patients p ON p.id = COALESCE(a.patient_id, ap.patient_id)
LEFT JOIN beds b ON a.bed_id = b.id
LEFT JOIN rooms r ON b.room_id = r.id
LEFT JOIN staff s ON s.id = COALESCE(a.attending_doctor_id, ap.doctor_id)
ORDER BY inv.created_at DESC
"""

_invoice_visit_link_checked = False


def ensure_invoice_visit_link(conn):
    """
    Let an invoice belong to a desk visit (an appointment) instead of a stay.

    invoices.admission_id was NOT NULL and an admission needs a bed, so the
    consultation fee and the outpatient course the desk prints on the slip
    could not be billed at all without inventing a stay on a bed the patient
    never used. They were simply never billed. This makes admission_id
    nullable, adds appointment_id (unique, so one visit can never be billed
    twice) and rebuilds the ledger view so visit invoices show up next to
    stays. Idempotent: each step runs only when it is missing.
    """
    global _invoice_visit_link_checked
    if _invoice_visit_link_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT COLUMN_NAME, IS_NULLABLE FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices'
        """)
        cols = {}
        for r in cur.fetchall() or []:
            cols[r['COLUMN_NAME'] if hasattr(r, 'keys') else r[0]] = \
                r['IS_NULLABLE'] if hasattr(r, 'keys') else r[1]
        if cols.get('admission_id') == 'NO':
            cur.execute("ALTER TABLE invoices MODIFY admission_id VARCHAR(64) NULL")
            print("[✓] invoices.admission_id may now be empty (visit invoices).")
        if 'appointment_id' not in cols:
            cur.execute("ALTER TABLE invoices ADD COLUMN appointment_id VARCHAR(64) NULL AFTER admission_id, "
                        "ADD UNIQUE KEY uq_invoices_appointment (appointment_id), "
                        "ADD CONSTRAINT fk_invoices_appointment FOREIGN KEY (appointment_id) "
                        "REFERENCES appointments(id) ON UPDATE CASCADE ON DELETE RESTRICT")
            print("[✓] invoices.appointment_id added.")
        cur.execute("""
            SELECT VIEW_DEFINITION FROM information_schema.VIEWS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'v_financial_ledger'
        """)
        row = cur.fetchone()
        definition = str((row['VIEW_DEFINITION'] if hasattr(row, 'keys') else row[0]) if row else '')
        if 'appointment_id' not in definition or 'invoice_items' not in definition:
            cur.execute(FINANCIAL_LEDGER_VIEW_SQL)
            print("[✓] v_financial_ledger now lists visit invoices and items.")
        conn.commit()
        _invoice_visit_link_checked = True
    except Exception as e:
        print(f"[!] Could not link invoices to visits: {e}")


_transaction_payroll_month_checked = False


def ensure_transaction_payroll_month(conn):
    """
    Add accounting_transactions.payroll_month (CHAR(7) 'YYYY-MM', NULL for
    anything that is not a salary payout).

    A salary payout recorded only the day it was entered, so September's pay
    handed out on 3 October looked like October's: the page then offered
    September again, and October's real payout was refused as a repeat.
    The month being paid is now its own column, so "already paid" can be
    checked on the server against the month, not the recording date.
    Idempotent: the column and index are added only when missing.
    """
    global _transaction_payroll_month_checked
    if _transaction_payroll_month_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT COLUMN_NAME FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'accounting_transactions'
              AND COLUMN_NAME = 'payroll_month'
        """)
        if not cur.fetchone():
            cur.execute("ALTER TABLE accounting_transactions ADD COLUMN payroll_month CHAR(7) NULL, "
                        "ADD KEY idx_accounting_payroll (related_staff_id, payroll_month)")
            print("[✓] accounting_transactions.payroll_month added.")
        conn.commit()
        _transaction_payroll_month_checked = True
    except Exception as e:
        print(f"[!] Could not add accounting_transactions.payroll_month: {e}")


_medication_purchases_checked = False


def ensure_medication_purchases(conn):
    """
    Create medication_purchases table if it does not exist yet.
    Allows recording clinic medication purchases and linking them directly
    to accounting expenses and inventory stock.
    """
    global _medication_purchases_checked
    if _medication_purchases_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS medication_purchases (
                id VARCHAR(64) PRIMARY KEY,
                purchase_date DATE NOT NULL,
                medication_id VARCHAR(64),
                medication_name VARCHAR(255) NOT NULL,
                category VARCHAR(128),
                form VARCHAR(64),
                quantity DECIMAL(10,2) NOT NULL CHECK(quantity > 0),
                unit_price DECIMAL(14,2) NOT NULL CHECK(unit_price >= 0),
                total_price DECIMAL(14,2) NOT NULL CHECK(total_price >= 0),
                payment_method VARCHAR(32) NOT NULL DEFAULT 'cash' CHECK(payment_method IN (
                    'cash', 'cash_register', 'terminal', 'card_transfer', 'payme_click', 'bank_wire'
                )),
                supplier_name VARCHAR(255),
                invoice_number VARCHAR(128),
                notes TEXT,
                accounting_transaction_id VARCHAR(128),
                recorded_by_staff_id VARCHAR(64),
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (medication_id) REFERENCES medications_catalog(id) ON UPDATE CASCADE ON DELETE SET NULL,
                FOREIGN KEY (accounting_transaction_id) REFERENCES accounting_transactions(id) ON UPDATE CASCADE ON DELETE SET NULL,
                FOREIGN KEY (recorded_by_staff_id) REFERENCES staff(id) ON UPDATE CASCADE ON DELETE SET NULL,
                INDEX idx_med_purchase_date (purchase_date)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        # Which warehouse receipt (inventory_receipts) booked this purchase.
        # Rows made before the warehouse existed have none.
        cur.execute("""SELECT COUNT(*) AS n FROM information_schema.COLUMNS
                       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'medication_purchases'
                         AND COLUMN_NAME = 'receipt_id'""")
        _n = cur.fetchone()
        if not (_n['n'] if hasattr(_n, 'keys') else _n[0]):
            cur.execute("ALTER TABLE medication_purchases ADD COLUMN receipt_id VARCHAR(64) NULL")
            cur.execute("CREATE INDEX idx_med_purchase_receipt ON medication_purchases (receipt_id)")
        conn.commit()
        _medication_purchases_checked = True
    except Exception as e:
        print(f"[!] Could not create medication_purchases table: {e}")


_user_sessions_checked = False


def ensure_user_sessions(conn):
    """
    Create user_sessions, where sign-ins are kept so a restart keeps them.

    Sessions used to live only in the server's memory, so every deploy or
    restart signed the whole clinic out mid-shift and unsaved forms were lost
    at the next click. auth.py now records each session here and restores it
    after a restart. Only a SHA-256 hash of the cookie token is stored: a copy
    of this table (a backup, a dump handed to a vendor) must not be usable to
    sign in as anyone. Times are UTC. The user record itself is not copied
    here; it is re-read from data/users.json on restore, so a blocked or
    deleted account or a changed role takes effect.
    """
    global _user_sessions_checked
    if _user_sessions_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_sessions (
                token_hash CHAR(64) NOT NULL PRIMARY KEY,
                username VARCHAR(100) NOT NULL,
                user_id VARCHAR(64),
                created_at DATETIME NOT NULL,
                last_seen DATETIME NOT NULL,
                ip_address VARCHAR(64),
                user_agent VARCHAR(255),
                INDEX idx_user_sessions_username (username),
                INDEX idx_user_sessions_last_seen (last_seen)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        conn.commit()
        _user_sessions_checked = True
    except Exception as e:
        print(f"[!] Could not create user_sessions table: {e}")


_patient_dossiers_checked = False

def ensure_patient_dossiers_table(conn):
    """
    Ensure the patient_dossiers table exists for tracking generated and uploaded
    patient PDF dossiers and medical records.
    """
    global _patient_dossiers_checked
    if _patient_dossiers_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS patient_dossiers (
                id VARCHAR(64) PRIMARY KEY,
                patient_id VARCHAR(64) NOT NULL,
                patient_code VARCHAR(64) NULL,
                patient_name VARCHAR(255) NOT NULL,
                admission_id VARCHAR(64) NULL,
                doc_type VARCHAR(32) NOT NULL DEFAULT '4_page',
                page_count INT NOT NULL DEFAULT 4,
                file_name VARCHAR(255) NOT NULL,
                file_path VARCHAR(512) NOT NULL,
                file_size INT NOT NULL DEFAULT 0,
                diagnosis VARCHAR(255) NULL,
                medications_count INT NOT NULL DEFAULT 0,
                created_by VARCHAR(100) NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                notes TEXT NULL,
                INDEX idx_pd_patient (patient_id),
                INDEX idx_pd_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        """)
        conn.commit()
        _patient_dossiers_checked = True
    except Exception as e:
        print(f"[!] Could not create patient_dossiers table: {e}")



_building_2_rooms_checked = False

def ensure_building_2_rooms(conn):
    """
    Ensure the 5 new rooms and 10 beds for Building 2 exist in the database.
    Safe and idempotent.
    """
    global _building_2_rooms_checked
    if _building_2_rooms_checked:
        return
    try:
        cur = conn.cursor()
        # 1. Ensure building_number column on rooms table
        cur.execute("""
            SELECT COLUMN_NAME FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rooms' AND COLUMN_NAME = 'building_number'
        """)
        if not cur.fetchone():
            try:
                cur.execute("ALTER TABLE rooms ADD COLUMN building_number INT NOT NULL DEFAULT 1 AFTER id")
                conn.commit()
                print("[✓] rooms.building_number column added.")
            except Exception as e_col:
                print(f"[!] Note adding rooms.building_number: {e_col}")

        # 2. Seed Building 2 rooms (5 rooms) — INSERT IGNORE so admin edits persist across restarts
        b2_rooms = [
            ('ROOM-B2-04', 2, 1, '4', "2-Bino 4-Xona (2 o'rinli)", 'standard_ward', 2),
            ('ROOM-B2-05', 2, 1, '5', "2-Bino 5-Xona (3 o'rinli)", 'standard_ward', 3),
            ('ROOM-B2-01', 2, 2, '1', "2-Bino 1-Xona (VIP 1 o'rinli)", 'vip_ward', 1),
            ('ROOM-B2-02', 2, 2, '2', "2-Bino 2-Xona (2 o'rinli)", 'standard_ward', 2),
            ('ROOM-B2-03', 2, 2, '3', "2-Bino 3-Xona (2 o'rinli)", 'standard_ward', 2),
        ]
        for rid, bldg, fl, rnum, rname, rtype, cap in b2_rooms:
            cur.execute("""
                INSERT IGNORE INTO rooms (id, building_number, floor_number, room_number, room_name_uz, room_type, total_capacity, is_active)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1)
            """, (rid, bldg, fl, rnum, rname, rtype, cap))

        # 3. Seed Building 2 beds (10 beds) — INSERT IGNORE so customized rates persist across restarts
        b2_beds = [
            ('BED-B2-4A', 'ROOM-B2-04', 'B2-4A', 'standard', 720000.0),
            ('BED-B2-4B', 'ROOM-B2-04', 'B2-4B', 'standard', 720000.0),
            ('BED-B2-5A', 'ROOM-B2-05', 'B2-5A', 'standard', 800000.0),
            ('BED-B2-5B', 'ROOM-B2-05', 'B2-5B', 'standard', 800000.0),
            ('BED-B2-5C', 'ROOM-B2-05', 'B2-5C', 'standard', 800000.0),
            ('BED-B2-1',  'ROOM-B2-01', 'B2-1',  'vip',     1000000.0),
            ('BED-B2-2A', 'ROOM-B2-02', 'B2-2A', 'standard', 720000.0),
            ('BED-B2-2B', 'ROOM-B2-02', 'B2-2B', 'standard', 720000.0),
            ('BED-B2-3A', 'ROOM-B2-03', 'B2-3A', 'standard', 800000.0),
            ('BED-B2-3B', 'ROOM-B2-03', 'B2-3B', 'standard', 800000.0),
        ]
        for bid, rid, bcode, btype, rate in b2_beds:
            cur.execute("""
                INSERT IGNORE INTO beds (id, room_id, bed_code, bed_type, default_daily_rate, status)
                VALUES (?, ?, ?, ?, ?, 'operational')
            """, (bid, rid, bcode, btype, rate))

        conn.commit()
        _building_2_rooms_checked = True
    except Exception as e:
        print(f"[!] ensure_building_2_rooms notice: {e}")


_prescription_diluent_checked = False

def ensure_prescription_diluent_column(conn):
    """
    Ensure prescriptions table has the diluent column (fiz rastvor / erituvchi).
    Safe and idempotent.
    """
    global _prescription_diluent_checked
    if _prescription_diluent_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT COLUMN_NAME FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'prescriptions' AND COLUMN_NAME = 'diluent'
        """)
        if not cur.fetchone():
            cur.execute("ALTER TABLE prescriptions ADD COLUMN diluent VARCHAR(255) NULL AFTER dosage")
            conn.commit()
            print("[+] prescriptions.diluent column added.")
        _prescription_diluent_checked = True
    except Exception as e:
        print(f"[!] ensure_prescription_diluent_column notice: {e}")


def list_patient_dossiers(conn, patient_id=None, limit=200):
    """
    List patient dossiers, optionally filtered by patient_id.
    """
    ensure_patient_dossiers_table(conn)
    safe_limit = max(1, min(int(limit or 200), 1000))
    cur = conn.cursor()
    if patient_id:
        cur.execute(f"""
            SELECT * FROM patient_dossiers
            WHERE patient_id = %s OR patient_code = %s
            ORDER BY created_at DESC LIMIT {safe_limit}
        """, (patient_id, patient_id))
    else:
        cur.execute(f"SELECT * FROM patient_dossiers ORDER BY created_at DESC LIMIT {safe_limit}")
    return [dict(r) for r in cur.fetchall()]


def get_patient_dossier_by_id(conn, dossier_id):
    """
    Fetch a single dossier record by ID.
    """
    ensure_patient_dossiers_table(conn)
    cur = conn.cursor()
    cur.execute("SELECT * FROM patient_dossiers WHERE id = %s", (dossier_id,))
    row = cur.fetchone()
    return dict(row) if row else None


def create_patient_dossier_record(conn, data=None, **kwargs):
    """
    Insert a newly generated or uploaded dossier into patient_dossiers.
    Accepts data dictionary or keyword arguments, returning the saved record.
    """
    if data is None:
        data = kwargs
    elif isinstance(data, dict) and kwargs:
        data = dict(data)
        data.update(kwargs)
    ensure_patient_dossiers_table(conn)
    cur = conn.cursor()
    dossier_id = data.get('id') or f"DOS-{_dt.datetime.now().strftime('%Y%m%d%H%M%S')}-{os.urandom(2).hex().upper()}"
    cur.execute("""
        INSERT INTO patient_dossiers (
            id, patient_id, patient_code, patient_name, admission_id,
            doc_type, page_count, file_name, file_path, file_size,
            diagnosis, medications_count, created_by, notes, created_at
        ) VALUES (
            %s, %s, %s, %s, %s,
            %s, %s, %s, %s, %s,
            %s, %s, %s, %s, NOW()
        )
    """, (
        dossier_id,
        data.get('patient_id'),
        data.get('patient_code'),
        data.get('patient_name'),
        data.get('admission_id'),
        data.get('doc_type', '4_page'),
        data.get('page_count', 4),
        data.get('file_name'),
        data.get('file_path'),
        data.get('file_size', 0),
        data.get('diagnosis'),
        data.get('medications_count', 0),
        data.get('created_by'),
        data.get('notes')
    ))
    conn.commit()
    return get_patient_dossier_by_id(conn, dossier_id) or {'id': dossier_id, **data}


def delete_patient_dossier_record(conn, dossier_id):
    """
    Delete a dossier record by ID.
    """
    ensure_patient_dossiers_table(conn)
    cur = conn.cursor()
    cur.execute("DELETE FROM patient_dossiers WHERE id = %s", (dossier_id,))
    conn.commit()
    return cur.rowcount > 0


def list_room_availability(conn, start_date, end_date):
    """
    The occupancy board for one date range, room by room.

    The reception desk needs to answer "what is free between these two dates?",
    which v_bed_live_status cannot do: that view is fixed on CURDATE() and only
    ever describes today. This walks the same admissions with the same overlap
    rule as find_booking_conflict, so a bed the board paints green is a bed the
    booking guard will actually accept — they used to be two separate pieces of
    arithmetic in two languages, and the browser's copy also mixed in bookings
    held in localStorage that no other machine could see.

    Per bed the verdict is one of:
      out_of_service / maintenance / cleaning   the bed is physically unusable
      occupied           a stay already covers the first day of the range
      room_locked        a room-mate holds the whole room for these dates
      partial_conflict   free on the first day, but a stay lands later in range
      available          free for the whole range
    """
    cur = conn.cursor()
    ws = str(start_date)[:10]
    we = str(end_date)[:10]
    # A stay is never shorter than one night, so a window that starts and ends
    # on the same day still asks about that night rather than about nothing.
    if we <= ws:
        we = (datetime.strptime(ws, '%Y-%m-%d').date() + timedelta(days=1)).isoformat()

    cur.execute("""
        SELECT r.id AS room_id, COALESCE(r.building_number, 1) AS building_number,
               r.floor_number, r.room_number, r.room_name_uz,
               r.room_type, r.total_capacity,
               b.id AS bed_id, b.bed_code, b.bed_type, b.default_daily_rate,
               b.status AS physical_status
        FROM rooms r
        JOIN beds b ON b.room_id = r.id
        WHERE r.is_active = 1
        ORDER BY r.building_number, r.floor_number, r.room_number, b.bed_code
    """)
    bed_rows = [dict(r) for r in cur.fetchall()]

    # Every active stay touching the window, plus the next one after it so the
    # desk can see how long a free bed stays free before the next arrival.
    cur.execute("""
        SELECT a.id, a.bed_id, a.patient_id, a.program_type, a.start_date,
               COALESCE(a.actual_end_date, a.planned_end_date) AS end_date,
               p.full_name AS patient_name, p.patient_code,
               s.full_name AS doctor_name
        FROM admissions a
        JOIN patients p ON a.patient_id = p.id
        LEFT JOIN staff s ON a.attending_doctor_id = s.id
        WHERE a.status = 'active'
          AND ? > a.start_date
          AND ? < GREATEST(COALESCE(a.actual_end_date, a.planned_end_date),
                           DATE_ADD(a.start_date, INTERVAL 1 DAY))
    """, (we, ws))
    overlapping = [dict(r) for r in cur.fetchall()]

    cur.execute("""
        SELECT a.bed_id, MIN(a.start_date) AS next_start
        FROM admissions a
        WHERE a.status = 'active' AND a.start_date >= ?
        GROUP BY a.bed_id
    """, (we,))
    next_by_bed = {str(r['bed_id'] if isinstance(r, dict) or hasattr(r, 'keys') else r[0]):
                   str((r['next_start'] if isinstance(r, dict) or hasattr(r, 'keys') else r[1]))[:10]
                   for r in cur.fetchall()}

    by_bed = {}
    for stay in overlapping:
        by_bed.setdefault(str(stay['bed_id']), []).append(stay)

    rooms = {}
    for row in bed_rows:
        room_id = str(row['room_id'])
        room = rooms.get(room_id)
        if room is None:
            room = rooms[room_id] = {
                'room_id': room_id,
                'building_number': row.get('building_number', 1),
                'floor_number': row['floor_number'],
                'room_number': row['room_number'],
                'room_name_uz': row['room_name_uz'],
                'room_type': row['room_type'],
                'total_capacity': row['total_capacity'],
                'beds': [],
            }
        room['beds'].append(row)

    result = []
    for room in rooms.values():
        room_bed_ids = [str(b['bed_id']) for b in room['beds']]
        # A whole-room booking on any bed of this room holds all of them.
        room_lock = None
        for bid in room_bed_ids:
            for stay in by_bed.get(bid, []):
                if is_full_room_program(stay['program_type']):
                    room_lock = stay
                    break
            if room_lock:
                break

        beds_out = []
        for bed in room['beds']:
            bid = str(bed['bed_id'])
            stays = sorted(by_bed.get(bid, []), key=lambda s: str(s['start_date']))
            covering = [s for s in stays if str(s['start_date'])[:10] <= ws]
            later = [s for s in stays if str(s['start_date'])[:10] > ws]
            physical = str(bed['physical_status'])

            entry = {
                'bed_id': bid,
                'bed_code': bed['bed_code'],
                'bed_type': bed['bed_type'],
                'default_daily_rate': float(bed['default_daily_rate'] or 0),
                'physical_status': physical,
                'room_id': room['room_id'],
                'building_number': room.get('building_number', 1),
                'building': room.get('building_number', 1),
                'room_number': room['room_number'],
                'room_name_uz': room['room_name_uz'],
                'floor_number': room['floor_number'],
                'occupant': None,
                'conflict': None,
                'next_booking': next_by_bed.get(bid),
            }

            if physical in ('maintenance', 'out_of_service', 'cleaning'):
                entry['status'] = physical
            elif covering:
                s = covering[0]
                entry['status'] = 'occupied'
                entry['occupant'] = _stay_brief(s)
            elif room_lock and str(room_lock['bed_id']) != bid:
                entry['status'] = 'room_locked'
                entry['occupant'] = _stay_brief(room_lock)
            elif later:
                entry['status'] = 'partial_conflict'
                entry['conflict'] = _stay_brief(later[0])
            else:
                entry['status'] = 'available'
            beds_out.append(entry)

        free = [b for b in beds_out if b['status'] == 'available']
        room_out = dict(room)
        room_out['beds'] = beds_out
        room_out['free_beds'] = len(free)
        room_out['status'] = ('free' if len(free) == len(beds_out)
                              else 'full' if not free else 'partial')
        room_out['locked_whole_room'] = bool(room_lock)
        result.append(room_out)

    all_beds = [b for r in result for b in r['beds']]
    summary = {
        'total_beds': len(all_beds),
        'available': sum(1 for b in all_beds if b['status'] == 'available'),
        'occupied': sum(1 for b in all_beds if b['status'] == 'occupied'),
        'room_locked': sum(1 for b in all_beds if b['status'] == 'room_locked'),
        'partial_conflict': sum(1 for b in all_beds if b['status'] == 'partial_conflict'),
        'cleaning': sum(1 for b in all_beds if b['status'] == 'cleaning'),
        'unusable': sum(1 for b in all_beds
                        if b['status'] in ('maintenance', 'out_of_service')),
        'free_rooms': sum(1 for r in result if r['status'] == 'free'),
        'total_rooms': len(result),
    }
    return {'start': ws, 'end': we, 'summary': summary, 'rooms': result}


def _stay_brief(stay):
    """The few fields the reception board shows about whoever holds a bed."""
    return {
        'admission_id': stay['id'],
        'patient_id': stay['patient_id'],
        'patient_name': stay['patient_name'],
        'patient_code': stay['patient_code'],
        'doctor_name': stay['doctor_name'],
        'program_type': stay['program_type'],
        'start_date': str(stay['start_date'])[:10],
        'end_date': str(stay['end_date'])[:10],
        'is_full_room': is_full_room_program(stay['program_type']),
    }


def discharge_patient(conn, admission_id, actual_end_date, discharge_summary=None):
    """
    Atomic patient discharge:
    1. Validates admission is 'active' and discharge date >= start_date.
    2. Sets admission status to 'discharged' and records actual_end_date.
    3. Prunes or deletes any future bed segments to prevent check constraint collisions on backdated discharges.
    4. Clamps active stay segment safely.
    5. Transitions bed hardware state to 'cleaning' for mandatory clinical sanitation.
    6. Updates patient status to 'discharged' only if they have no other active admissions.
    """
    try:
        cur = conn.cursor()
        d_discharge = datetime.strptime(str(actual_end_date), '%Y-%m-%d').date()

        cur.execute("SELECT patient_id, bed_id, status, start_date, planned_end_date FROM admissions WHERE id = ?", (admission_id,))
        adm = cur.fetchone()
        if not adm:
            return False, f"Qabul (ID: {admission_id}) topilmadi."

        curr_status = adm['status'] if isinstance(adm, dict) or hasattr(adm, 'keys') else adm[2]
        if curr_status != 'active':
            return False, f"Ushbu qabul allaqachon yakunlangan yoki faol emas (holati: {curr_status})."

        raw_adm_start = adm['start_date'] if isinstance(adm, dict) or hasattr(adm, 'keys') else adm[3]
        raw_planned_end = adm['planned_end_date'] if isinstance(adm, dict) or hasattr(adm, 'keys') else adm[4]
        d_adm_start = datetime.strptime(str(raw_adm_start)[:10], '%Y-%m-%d').date()
        d_planned_end = datetime.strptime(str(raw_planned_end)[:10], '%Y-%m-%d').date() if raw_planned_end else None
        if d_discharge < d_adm_start:
            return False, f"Chiqarish sanasi ({d_discharge}) yotqizish sanasidan ({d_adm_start}) oldin bo'lishi mumkin emas."

        patient_id = adm['patient_id'] if isinstance(adm, dict) or hasattr(adm, 'keys') else adm[0]
        bed_id = adm['bed_id'] if isinstance(adm, dict) or hasattr(adm, 'keys') else adm[1]

        # 1. Update Admission record
        cur.execute("""
            UPDATE admissions 
            SET status = 'discharged', actual_end_date = ?, discharge_summary = ?, updated_at = CURRENT_TIMESTAMP 
            WHERE id = ?
        """, (actual_end_date, discharge_summary, admission_id))

        inv_id = f"INV-{admission_id}"

        # 2. Backdated Discharge Safety: Prune any segments that started after actual_end_date
        cur.execute("""
            DELETE FROM invoice_items 
            WHERE invoice_id = ? AND item_type = 'bed_stay' AND service_start_date > ?
        """, (inv_id, actual_end_date))

        # 3. Locate remaining bed_stay segments; prune a 0-day same-day transferred segment when an earlier segment exists
        cur.execute("""
            SELECT id, service_name, service_start_date FROM invoice_items 
            WHERE invoice_id = ? AND item_type = 'bed_stay' 
            ORDER BY id DESC
        """, (inv_id,))
        remaining_items = cur.fetchall() or []

        if len(remaining_items) > 1:
            top = remaining_items[0]
            top_id = top['id'] if isinstance(top, dict) or hasattr(top, 'keys') else top[0]
            top_raw_start = top['service_start_date'] if isinstance(top, dict) or hasattr(top, 'keys') else top[2]
            top_start = datetime.strptime(str(top_raw_start)[:10], '%Y-%m-%d').date() if top_raw_start else d_adm_start
            if d_discharge <= top_start:
                cur.execute("DELETE FROM invoice_items WHERE id = ?", (top_id,))
                remaining_items = remaining_items[1:]

        latest_item = remaining_items[0] if remaining_items else None

        if latest_item:
            item_id = latest_item['id'] if isinstance(latest_item, dict) or hasattr(latest_item, 'keys') else latest_item[0]
            orig_name = latest_item['service_name'] if isinstance(latest_item, dict) or hasattr(latest_item, 'keys') else latest_item[1]
            raw_start = latest_item['service_start_date'] if isinstance(latest_item, dict) or hasattr(latest_item, 'keys') else latest_item[2]

            d_start = datetime.strptime(str(raw_start)[:10], '%Y-%m-%d').date() if raw_start else d_adm_start

            if d_discharge < d_start:
                cur.execute("DELETE FROM invoice_items WHERE id = ?", (item_id,))
            else:
                actual_days = max(1, (d_discharge - d_start).days)
                is_early = bool(d_planned_end and d_discharge < d_planned_end)
                suffix = " (Muddatidan oldin chiqarildi)" if is_early else " (Chiqarildi)"
                updated_name = orig_name if suffix in str(orig_name) else f"{orig_name}{suffix}"
                cur.execute("""
                    UPDATE invoice_items 
                    SET service_end_date = ?,
                        quantity = ?,
                        service_name = ?
                    WHERE id = ?
                """, (actual_end_date, actual_days, updated_name, item_id))

        # 4. Mandatory Clinical Sanitation: transition bed hardware status to 'cleaning'
        cur.execute("UPDATE beds SET status = 'cleaning', updated_at = CURRENT_TIMESTAMP WHERE id = ?", (bed_id,))

        # 5. Update patient master status only if no other active admissions exist
        cur.execute("SELECT COUNT(*) AS active_count FROM admissions WHERE patient_id = ? AND status = 'active' AND id != ?", (patient_id, admission_id))
        _act_row = cur.fetchone()
        _remaining_active = (_act_row['active_count'] if isinstance(_act_row, dict) else _act_row[0]) if _act_row else 0
        if _remaining_active == 0:
            cur.execute("UPDATE patients SET status = 'discharged', updated_at = CURRENT_TIMESTAMP WHERE id = ?", (patient_id,))

        conn.commit()
        return True, {"admission_id": admission_id, "actual_end_date": str(actual_end_date), "bed_status": "cleaning"}
    except Exception as e:
        conn.rollback()
        return False, str(e)



_referrals_table_checked = False

def ensure_referrals_schema(conn):
    global _referrals_table_checked
    if _referrals_table_checked:
        return
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS referral_doctors (
                id VARCHAR(64) PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                staff_id VARCHAR(64) DEFAULT NULL,
                phone VARCHAR(64) DEFAULT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT '1',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_ref_doc_staff (staff_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS patient_referrals (
                id VARCHAR(64) PRIMARY KEY,
                patient_id VARCHAR(64) DEFAULT NULL,
                admission_id VARCHAR(64) DEFAULT NULL,
                appointment_id VARCHAR(64) DEFAULT NULL,
                invoice_id VARCHAR(64) DEFAULT NULL,
                patient_name VARCHAR(255) NOT NULL,
                doctor_referral_id VARCHAR(64) NOT NULL,
                doctor_name VARCHAR(255) NOT NULL,
                fee_type VARCHAR(32) NOT NULL DEFAULT 'percent_10',
                fixed_amount DECIMAL(14,2) NOT NULL DEFAULT '0.00',
                base_total_billed DECIMAL(14,2) NOT NULL DEFAULT '0.00',
                calculated_amount DECIMAL(14,2) NOT NULL DEFAULT '0.00',
                status VARCHAR(32) NOT NULL DEFAULT 'pending',
                payment_transaction_id VARCHAR(64) DEFAULT NULL,
                paid_at DATETIME DEFAULT NULL,
                paid_by VARCHAR(64) DEFAULT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                notes TEXT,
                INDEX idx_ref_patient (patient_id),
                INDEX idx_ref_doctor (doctor_referral_id),
                INDEX idx_ref_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        """)
        conn.commit()
        _referrals_table_checked = True
    except Exception as e:
        print(f"[!] Could not ensure referrals schema: {e}")
