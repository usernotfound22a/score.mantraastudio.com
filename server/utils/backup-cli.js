'use strict';

const { writeBackupFiles } = require('./export');

try {
  const result = writeBackupFiles();
  console.log(`Backup complete: ${result.jsonPath} (${result.tables.length} tables)`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
