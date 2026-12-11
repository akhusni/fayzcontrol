# Code Mapping & Token Management Rules

## 1. Zero Full-File Dumps for Large Files
- Never read full contents of files > 200 lines (e.g. `server.py`, `inventory.py`, `doctor.html`, `medical_blank.html`, `test_clinic.py`, SQL schemas, or JSON data files).
- Use `map_symbols` (via `code-mapper` MCP server or `code_mapper_cli.py`) to extract classes, functions, and API routes with exact line numbers first.

## 2. Bounded Line Reads
- Once the symbol location is identified, read only the target line range using `read_code_slice` or `view_file` with `StartLine` and `EndLine` (limit to 30-100 lines).

## 3. Surgical Editing
- Never rewrite entire files. Use `replace_file_content` targeting the exact block.
- Immediately verify syntax after editing using `verify_syntax` (`python -m py_compile` or `node --check`).
