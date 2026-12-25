"""Kayıtlı trafik deneyleri: harita, yol değişiklikleri, model ayarları ve ölçülen etki birlikte saklanır.

Kayıt değişmez (yalnız adı değişir): aynı deney sonradan aynı harita ve sonuçla yeniden açılır.
"""
import json
import os
import re
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

DB_PATH = Path(os.getenv("GEOSIM_EXPERIMENTS_DB", str(Path(__file__).resolve().parent / "data" / "experiments.sqlite3")))
MAX_BYTES = 80_000_000
REQUIRED = ("target", "settings", "area", "scenario", "result")
router = APIRouter(prefix="/api/experiments", tags=["Saved traffic experiments"])


class ExperimentSave(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    summary: dict
    payload: dict


class ExperimentRename(BaseModel):
    name: str = Field(min_length=1, max_length=160)


@contextmanager
def _connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.execute("CREATE TABLE IF NOT EXISTS experiments (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, summary TEXT NOT NULL, payload TEXT NOT NULL)")
    try:
        with db:
            yield db
    finally:
        db.close()


def _check_id(experiment_id):
    if not re.fullmatch(r"[a-f0-9]{32}", experiment_id):
        raise HTTPException(422, "Geçersiz deney kimliği.")


def _clean_name(name):
    if not name.strip():
        raise HTTPException(422, "Deney adı boş olamaz.")
    return name.strip()


def _head(row):
    return {"id": row[0], "name": row[1], "created_at": row[2], "summary": json.loads(row[3])}


@router.get("")
def list_experiments():
    with _connect() as db:
        rows = db.execute("SELECT id, name, created_at, summary FROM experiments ORDER BY created_at DESC").fetchall()
    return {"experiments": [_head(row) for row in rows]}


@router.post("", status_code=201)
def save_experiment(req: ExperimentSave):
    name = _clean_name(req.name)
    if any(not req.payload.get(key) for key in REQUIRED) or not req.payload["area"].get("roads"):
        raise HTTPException(422, "Deney kaydı eksik: harita, değişiklik, ayar ve ölçüm sonucu gerekli.")
    try:
        summary = json.dumps(req.summary, ensure_ascii=False, allow_nan=False)
        payload = json.dumps(req.payload, ensure_ascii=False, allow_nan=False)
    except ValueError:
        raise HTTPException(422, "Sonlu olmayan sayılar kaydedilemez.")
    if len(payload) > MAX_BYTES:
        raise HTTPException(413, "Deney kaydı çok büyük; daha küçük bir alanla deneyin.")
    row = (uuid.uuid4().hex, name, datetime.now(timezone.utc).isoformat(), summary, payload)
    with _connect() as db:
        db.execute("INSERT INTO experiments VALUES(?,?,?,?,?)", row)
    return _head(row)


@router.get("/{experiment_id}")
def get_experiment(experiment_id: str):
    _check_id(experiment_id)
    with _connect() as db:
        row = db.execute("SELECT id, name, created_at, summary, payload FROM experiments WHERE id=?", (experiment_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Kayıtlı deney bulunamadı.")
    return {**_head(row), "payload": json.loads(row[4])}


@router.patch("/{experiment_id}/name")
def rename_experiment(experiment_id: str, req: ExperimentRename):
    _check_id(experiment_id)
    name = _clean_name(req.name)
    with _connect() as db:
        if not db.execute("UPDATE experiments SET name=? WHERE id=?", (name, experiment_id)).rowcount:
            raise HTTPException(404, "Kayıtlı deney bulunamadı.")
    return {"id": experiment_id, "name": name}


@router.delete("/{experiment_id}")
def delete_experiment(experiment_id: str):
    _check_id(experiment_id)
    with _connect() as db:
        if not db.execute("DELETE FROM experiments WHERE id=?", (experiment_id,)).rowcount:
            raise HTTPException(404, "Kayıtlı deney bulunamadı.")
    return {"deleted": experiment_id}
