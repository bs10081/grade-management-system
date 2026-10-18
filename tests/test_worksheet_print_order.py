import importlib.util
import sqlite3
from pathlib import Path


def test_roster_print_order_groups_stacks_without_changing_membership(tmp_path, monkeypatch):
    path = Path(__file__).resolve().parents[1] / 'scripts/generate_la_worksheet.py'
    spec = importlib.util.spec_from_file_location('worksheet_print_order', path)
    assert spec is not None and spec.loader is not None
    gen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gen)
    db = tmp_path / 'roster.db'
    rows = [(str(110000000 + i), f'Student {i}', '') for i in range(48)]
    with sqlite3.connect(db) as c:
        c.executescript('CREATE TABLE classes(id INTEGER,name TEXT,year INTEGER,semester INTEGER); CREATE TABLE students(id INTEGER,student_id TEXT,name TEXT,notes TEXT); CREATE TABLE class_students(class_id INTEGER,student_id INTEGER);')
        c.execute('INSERT INTO classes VALUES(2,?,2026,1)', (gen.COURSE_NAME,))
        c.executemany('INSERT INTO students VALUES(?,?,?,?)', [(i, *r) for i,r in enumerate(rows)])
        c.executemany('INSERT INTO class_students VALUES(2,?)', [(i,) for i in range(48)])
    monkeypatch.setattr(gen, 'DB_PATH', db)
    printed = gen.load_roster()
    keys = [(gen.stack_index_for(sid), sid) for sid, _, _ in printed]
    assert keys == sorted(keys), 'PDF roster must group A–F then sort student IDs inside each stack'
    assert set(printed) == set(rows)
