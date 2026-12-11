import { expect, it } from 'vitest'
import type { DatabaseEngine } from '../../src/shared/database-engines'
import { mayChangeDatabase } from '../../src/language/query-changes'

it.each<[DatabaseEngine, string]>([
  ['sqlite', '-- update a single row\nUPDATE accounts SET balance = :balance'],
  ['sqlite', 'WITH new_rows AS (SELECT 1) INSERT INTO accounts SELECT * FROM new_rows'],
  ['sqlite', "SELECT ';'; DROP TABLE accounts"],
  ['postgres', 'WITH changed AS (DELETE FROM accounts RETURNING id) SELECT * FROM changed'],
  ['postgres', 'SELECT id INTO archived FROM accounts'],
  ['postgres', 'COPY accounts FROM STDIN'],
  ['postgres', 'EXPLAIN (ANALYZE, BUFFERS) UPDATE accounts SET balance = 0'],
  ['postgres', 'EXPLAIN ANALYZE VERBOSE UPDATE accounts SET balance = 0'],
  ['mysql', 'SELECT 1; # Another statement\nLOAD DATA LOCAL INFILE \'accounts.csv\' INTO TABLE accounts'],
  ['mysql', "DELIMITER //\nCREATE PROCEDURE p() BEGIN SELECT 1; DELETE FROM accounts; END//"],
  ['mariadb', '/*M!100100 DELETE FROM accounts */'],
  ['sqlserver', 'SELECT * FROM accounts\nUPDATE accounts SET balance = 0'],
  ['sqlserver', 'SELECT 1\nGO\nTRUNCATE TABLE accounts'],
  ['azure-sql', 'SELECT * INTO #archived FROM accounts'],
  ['oracle', "BEGIN EXECUTE IMMEDIATE q'[DROP TABLE accounts]'; END;\n/"],
  ['duckdb', 'CREATE OR REPLACE TABLE archived AS SELECT 1'],
])('warns for %s SQL with write intent: %s', (engine, sql) => {
  expect(mayChangeDatabase(sql, engine)).toBe(true)
})

it.each<[DatabaseEngine, string]>([
  ['sqlite', "/* DROP TABLE accounts; */ SELECT 'UPDATE accounts; DELETE FROM accounts'"],
  ['sqlite', "SELECT replace('CREATE', 'CREATE', 'DELETE') AS [ALTER]"],
  ['sqlite', 'EXPLAIN QUERY PLAN DELETE FROM accounts'],
  ['postgres', 'WITH active AS (SELECT 1) SELECT * FROM active FOR UPDATE'],
  ['postgres', 'COPY (SELECT id FROM accounts) TO STDOUT'],
  ['postgres', 'EXPLAIN UPDATE accounts SET balance = 0'],
  ['postgres', 'EXPLAIN (ANALYZE FALSE) DELETE FROM accounts'],
  ['postgres', "SELECT :into, $$ DELETE FROM accounts; $$ AS sql"],
  ['mysql', "SELECT \"DELETE FROM accounts\"; SHOW TABLES"],
  ['mariadb', 'SELECT * FROM accounts FOR UPDATE SKIP LOCKED'],
  ['sqlserver', 'SELECT [CREATE], :update, REPLACE([label], \'DROP\', \'DELETE\') FROM accounts'],
  ['azure-sql', 'BEGIN TRANSACTION; SELECT 1; ROLLBACK;'],
  ['oracle', "SELECT q'[UPDATE accounts SET value = 'anything']' FROM dual"],
  ['duckdb', 'SHOW TABLES; SELECT count(*) FROM accounts'],
])('runs ordinary %s reads and transaction control without prompting: %s', (engine, sql) => {
  expect(mayChangeDatabase(sql, engine)).toBe(false)
})
