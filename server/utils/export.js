'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { db, all } = require('../db/database');
const logger = require('./logger');

const EXPORT_DIR = path.resolve(process.cwd(), 'exports');

function tableNames() {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);
}

function createBackup() {
  const data = {
    createdAt: new Date().toISOString(),
    version: 1,
    tables: {}
  };
  for (const table of tableNames()) {
    data.tables[table] = all(`SELECT * FROM ${table}`);
  }
  return data;
}

function toCsv(rows) {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const escape = (value) => {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers.join(','), ...rows.map((row) => headers.map((h) => escape(row[h])).join(','))].join('\n');
}

function writeBackupFiles() {
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  const backup = createBackup();
  const base = `cricket-backup-${Date.now()}`;
  const jsonPath = path.join(EXPORT_DIR, `${base}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify(backup, null, 2));
  for (const [table, rows] of Object.entries(backup.tables)) {
    fs.writeFileSync(path.join(EXPORT_DIR, `${base}-${table}.csv`), toCsv(rows));
  }
  logger.log(`Backup written to ${jsonPath}`);
  return { jsonPath, tables: Object.keys(backup.tables) };
}

module.exports = { createBackup, toCsv, writeBackupFiles, tableNames, EXPORT_DIR };
