import { enterWorkspaceSql, waitForConnectionIdle, waitForWorkspaceReady, runWorkspaceSql } from './workspace-ready'
import { databaseAction } from './workspace-actions'
import { tableAction, tableNode } from './explorer-actions'
import { verifyMigrationExport } from './migration-export'
import { openSeparateQueryTab } from './separate-query-tab'
import { _electron as electron, test, expect } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { quoteIdentifier } from '../../src/shared/sql/common'
import { engineSchema } from '../../src/shared/contracts'
import { transactionalDdl } from '../../src/shared/schema-changes'

for (const engine of engineSchema.options) test(`schema changes ${engine}: review, alteration, transaction decisions and destructive confirmation`, async ({}, testInfo) => {
  test.setTimeout(240000)
  test.skip(!(process.env.SQLCOMMANDER_TEST_DRIVERS ?? '').split(',').includes(engine === 'azure-sql' ? 'sqlserver' : engine), 'Engine not selected by Docker runner')
  const directory = mkdtempSync(join(tmpdir(), 'dbcommander-schema-ui-')), env: Record<string,string|undefined> = { ...process.env, SQLCOMMANDER_USER_DATA: directory }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ ...(process.env.SQLCOMMANDER_TEST_EXECUTABLE ? { executablePath: process.env.SQLCOMMANDER_TEST_EXECUTABLE } : { args: [resolve('.')] }), env: env as Record<string,string> })
  const page = await app.firstWindow(), name = `schema_ui_${Date.now()}`, transactional = transactionalDdl(engine), q = (value: string) => quoteIdentifier(value,engine)
  const editor = page.getByRole('dialog', { name: 'Schema changes', exact: true })
  // Oracle reviews and apply-time revalidation share a bounded 45-second catalog
  // inspection. Allow it to finish on hosted runners before asserting the result.
  const metadataTimeout = engine === 'oracle' ? 60000 : 5000
  async function run(sql: string) {
    await waitForConnectionIdle(page)
    await enterWorkspaceSql(page, sql)
    await page.getByRole('button', { name: /^Run SQL/ }).click(); await expect(page.locator('.status-text')).toHaveText('Completed')
    await waitForConnectionIdle(page)
  }
  async function openSchema() {
    await waitForConnectionIdle(page)
    await databaseAction(page, 'Schema changes')
    await expect(editor).toBeVisible()
  }
  async function review() {
    await editor.getByRole('button', { name: 'Review SQL', exact: true }).click()
    await expect(editor.getByLabel('Schema SQL preview')).toBeVisible({ timeout: metadataTimeout })
    const heading = editor.getByRole('heading', { name: 'Review SQL', exact: true })
    await expect(heading).toBeFocused(); await expect(heading).toBeInViewport({ ratio: 1 })
    await expect.poll(() => heading.evaluate(element => {
      const header = element.closest('.schema-editor')?.querySelector('.dialog-heading')
      return Boolean(header && element.getBoundingClientRect().top >= header.getBoundingClientRect().bottom)
    })).toBe(true)
  }
  async function approve() {
    await editor.getByLabel('I reviewed this SQL and its target.', { exact: true }).check()
    if (!transactional) {
      await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
      await editor.getByLabel('I understand this DDL commits immediately and cannot be rolled back.', { exact: true }).check()
    }
  }
  async function apply() {
    await editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true }).click()
    await expect(editor.getByRole('status')).toHaveText(transactional ? /Close this dialog, then Commit or Rollback/ : /completed and committed/, { timeout: metadataTimeout })
  }
  async function settle(commit = true) {
    await editor.getByRole('button', { name: 'Close schema changes', exact: true }).click()
    await expect(editor).toBeHidden()
    if (transactional) {
      await expect(page.locator('.transaction-badge')).toHaveText('In transaction')
      await page.getByRole('button', { name: commit ? 'Commit' : 'Rollback', exact: true }).click()
      await expect(page.locator('.status-text')).toHaveText('Completed')
    }
    await waitForConnectionIdle(page)
  }
  async function create() {
    await openSchema()
    await editor.getByLabel('New object name').fill(name)
    if (engine !== 'duckdb') await editor.getByLabel('Column 1 generation').selectOption('identity')
    await editor.getByRole('button', { name: 'Add another column', exact: true }).click()
    await editor.getByLabel('Column 2 name').fill('computed_value')
    await editor.getByLabel('Column 2 type').selectOption('integer')
    await editor.getByLabel('Column 2 generation').selectOption('computed')
    await editor.getByLabel('Column 2 generated expression').fill(['mysql','mariadb'].includes(engine) ? '2 + 3' : `${q('id')} + 1`)
    await editor.getByRole('button', { name: 'Add another column', exact: true }).click()
    await editor.getByLabel('Column 3 name').fill('native_value')
    const nativeType = engine === 'postgres' || engine === 'duckdb' ? 'UUID' : engine === 'mysql' || engine === 'mariadb' ? 'VARBINARY' : engine === 'sqlite' ? 'BLOB' : engine === 'oracle' ? 'RAW' : 'UNIQUEIDENTIFIER'
    await editor.getByLabel('Column 3 type').selectOption(`builtin:${nativeType}`)
    if (['mysql','mariadb','oracle'].includes(engine)) await editor.getByLabel('Column 3 native length').fill('16')
    await editor.getByRole('button', { name: 'Add another column', exact: true }).click()
    await editor.getByLabel('Column 4 name').fill('parent_id'); await editor.getByLabel('Column 4 type').selectOption('integer')
    await editor.getByRole('button', { name: 'Add table constraint', exact: true }).click()
    await editor.getByLabel('Constraint 1 name').fill(name+'_check'); await editor.getByLabel('Constraint 1 expression').fill(`${q('parent_id')} > 0`)
    await editor.getByRole('button', { name: 'Add table constraint', exact: true }).click()
    await editor.getByLabel('Constraint 2 kind').selectOption('unique'); await editor.getByLabel('Constraint 2 name').fill(name+'_uniq'); await editor.getByLabel('Constraint 2 column native_value').check()
    await editor.getByRole('button', { name: 'Add table constraint', exact: true }).click()
    await editor.getByLabel('Constraint 3 kind').selectOption('foreign'); await editor.getByLabel('Constraint 3 name').fill(name+'_fk')
    await editor.getByLabel('Constraint 3 column native_value').check(); await editor.getByLabel('Constraint 3 column parent_id').check()
    await editor.getByLabel('Constraint 3 referenced column id').check(); await editor.getByLabel('Constraint 3 referenced column native_value').check()
    await expect(editor.getByLabel('Constraint 3 column native_value')).toHaveAttribute('aria-description', 'Column 1 of 2 in selected order')
    await expect(editor.getByLabel('Constraint 3 column parent_id')).toHaveAttribute('aria-description', 'Column 2 of 2 in selected order')
    await expect(editor.getByLabel('Constraint 3 referenced column id')).toHaveAttribute('aria-description', 'Referenced column 1 of 2 in matching order')
    await expect(editor.getByLabel('Constraint 3 referenced column native_value')).toHaveAttribute('aria-description', 'Referenced column 2 of 2 in matching order')
    await editor.getByLabel('Constraint 3 column native_value').uncheck(); await editor.getByLabel('Constraint 3 referenced column native_value').uncheck()
    await expect(editor.getByLabel('Constraint 3 column parent_id')).toHaveAttribute('aria-description', 'Column 1 of 1 in selected order')
    await expect(editor.getByLabel('Constraint 3 referenced column id')).toHaveAttribute('aria-description', 'Referenced column 1 of 1 in matching order')
    await page.screenshot({ path: testInfo.outputPath(`${engine}-constraints-form.png`) })
    await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(new RegExp(nativeType)); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/FOREIGN KEY/); await approve(); await apply()
  }
  try {
    await waitForWorkspaceReady(page)
    await page.getByRole('button', { name: 'Connect database', exact: true }).click()
    const form = page.getByRole('dialog'); await form.getByLabel('Database engine').selectOption(engine)
    if (['sqlite', 'duckdb'].includes(engine)) {
      await form.getByLabel('Open mode').selectOption('create'); await form.getByLabel('Database file').fill(join(directory, 'data.db'))
    } else {
      const prefix = engine === 'postgres' ? 'PG' : engine === 'azure-sql' ? 'SQLSERVER' : engine.toUpperCase()
      await form.getByLabel('Port', { exact: true }).fill(process.env[`SQLCOMMANDER_${prefix}_PORT`]!)
      await form.getByLabel(engine === 'oracle' ? 'Service name' : 'Database', { exact: true }).fill(engine === 'oracle' ? 'FREEPDB1' : 'dbcommander')
      await form.getByLabel('User', { exact: true }).fill('dbcommander'); await form.getByLabel('Password', { exact: true }).fill(['sqlserver', 'azure-sql'].includes(engine) ? 'Local-Test-Only!2026' : 'local-test-only')
      if (engine !== 'oracle') { await form.getByText('Custom CA certificate', { exact: true }).click(); await form.getByLabel('CA certificate PEM').fill(readFileSync(process.env[`SQLCOMMANDER_${prefix}_CA`]!, 'utf8')) }
    }
    await form.getByRole('button', { name: 'Connect', exact: true }).click(); await expect(form).not.toBeVisible()
    await run(engine === 'oracle' ? 'SELECT 42 AS preserved FROM dual' : 'SELECT 42 AS preserved')
    const buffer = await page.locator('.monaco-editor').innerText(), history = await page.evaluate(() => window.dbCommander.history())
    await openSchema()
    await editor.getByLabel('New object name').fill(name+'_draft')
    await editor.getByLabel('Column 1 default kind').selectOption('expression')
    await editor.getByLabel('Column 1 default expression').fill('1 + 2')
    await review()
    await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(transactional ? /^BEGIN/ : /^CREATE TABLE/)
    await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/DEFAULT \(1 \+ 2\)/)
    await page.screenshot({ path: testInfo.outputPath(`${engine}-schema-expression-review.png`) })
    await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
    const alternate = engine === 'oracle' ? 'BINARY_FLOAT' : engine === 'duckdb' ? 'HUGEINT' : engine === 'sqlite' ? 'REAL' : 'SMALLINT'
    await editor.getByLabel('Column 1 type').selectOption(`builtin:${alternate}`)
    await expect(editor.getByLabel('Schema SQL preview')).toHaveCount(0)
    await editor.getByLabel('Column 1 type').selectOption('integer'); await review()
    expect((await page.evaluate(() => window.dbCommander.history())).length).toBe(history.length)
    await editor.getByLabel('Column 1 default expression').fill('1); DROP TABLE important; --')
    await expect(editor.getByLabel('Schema SQL preview')).toHaveCount(0)
    await editor.getByRole('button', { name: 'Review SQL', exact: true }).click()
    await expect(editor.getByRole('alert')).toContainText(/unbalanced|statement separators/)
    expect((await page.evaluate(() => window.dbCommander.history())).length).toBe(history.length)
    await editor.getByLabel('Column 1 default expression').fill('1 + 2')
    await review()
    await editor.getByLabel('New object name').fill(name)
    await expect(editor.getByLabel('Schema SQL preview')).toHaveCount(0)
    await review()
    await expect(editor.getByLabel('Schema SQL preview')).not.toHaveValue(new RegExp(name+'_draft'))
    const preview = await editor.getByLabel('Schema SQL preview').inputValue(), file = join(directory,'review.sql')
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }) }, file)
    await editor.getByRole('button', { name: 'Save SQL', exact: true }).click(); await expect(editor.getByRole('status')).toHaveText('SQL saved.'); expect(readFileSync(file,'utf8')).toBe(preview)
    await verifyMigrationExport(app,page,engine,directory,testInfo,'change')
    await page.keyboard.press('Escape'); await expect(editor).not.toBeVisible()
    await expect(tableNode(page, `${name}`)).toHaveCount(0)
    await create()
    await page.screenshot({ path: testInfo.outputPath(`${engine}-schema-review.png`) })
    await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
    await editor.getByRole('button', { name: 'Close schema changes', exact: true }).click()
    await expect.poll(() => page.locator('.monaco-editor').innerText()).toBe(buffer)
    await expect(page.locator('.results-region')).toContainText('42')
    expect((await page.evaluate(() => window.dbCommander.history())).length).toBe(history.length+1)
    if (transactional) {
      await page.getByRole('button', { name: 'Rollback', exact: true }).click(); await expect(page.locator('.status-text')).toHaveText('Completed')
      await expect(page.getByRole('button', { name: /^Run SQL/ })).toBeEnabled()
      await expect(tableNode(page, `${name}`)).toHaveCount(0)
      await create(); await settle()
    }
    await page.getByLabel('Filter database objects').fill(name)
    await page.getByRole('button', { name: 'Begin', exact: true }).click(); await expect(page.locator('.transaction-badge')).toHaveText('In transaction')
    await tableAction(page, `${name}`, 'Alter table')
    await expect(editor.getByRole('button', { name: 'Review SQL', exact: true })).toBeDisabled(); await expect(editor.getByRole('alert')).toContainText('Commit or roll back')
    await editor.getByRole('button', { name: 'Close schema changes', exact: true }).click()
    await expect(editor).toBeHidden()
    await waitForConnectionIdle(page)
    await page.getByRole('button', { name: 'Rollback', exact: true }).click(); await expect(page.locator('.status-text')).toHaveText('Completed')
    await expect(page.getByRole('status', { name: 'Transaction status' })).toHaveText(engine === 'oracle' ? 'Manual commit mode' : 'Autocommit')
    if (['postgres','mysql','mariadb','oracle'].includes(engine)) {
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('computed_value')
      await editor.getByLabel('Column change').selectOption('generated-expression'); await editor.getByLabel('New generated expression').fill(['postgres','oracle'].includes(engine) ? `${q('id')} + 2` : '2 + 4')
      await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(engine === 'postgres' ? /SET EXPRESSION AS/ : /GENERATED ALWAYS AS/)
      await editor.getByLabel('New generated expression').fill(['postgres','oracle'].includes(engine) ? `${q('id')} + 3` : '2 + 5'); await expect(editor.getByLabel('Schema SQL preview')).toHaveCount(0)
      await review(); await approve(); await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
      await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check()
      await page.screenshot({ path: testInfo.outputPath(`${engine}-generated-alter-review.png`) })
      await apply(); await settle()
    }
    if (['postgres','oracle'].includes(engine)) {
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('id')
      await editor.getByLabel('Column change').selectOption('identity-mode'); await editor.getByLabel('New identity mode').selectOption('always')
      await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(engine === 'oracle' ? /GENERATED ALWAYS AS IDENTITY/ : /SET GENERATED ALWAYS/); await approve()
      await page.screenshot({ path: testInfo.outputPath(`${engine}-identity-alter-review.png`) })
      await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check(); await apply(); await settle()
    }
    if (['mysql','mariadb'].includes(engine)) {
      const identityTable = `${name}_identity`
      await openSchema(); await editor.getByLabel('New object name').fill(identityTable)
      await editor.getByLabel('Column 1 generation').selectOption('identity'); await review(); await approve(); await apply(); await settle()
      await expect(tableNode(page, identityTable)).toBeVisible()
      await tableAction(page, identityTable, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('id')
      await editor.getByLabel('Column change').selectOption('identity-drop'); await review()
      await expect(editor.getByLabel('Schema SQL preview')).not.toHaveValue(/AUTO_INCREMENT/); await approve()
      await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
      await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check(); await apply(); await settle()
      await tableAction(page, identityTable, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('id')
      await editor.getByLabel('Column change').selectOption('identity-add'); await review()
      await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/AUTO_INCREMENT/); await expect(editor.getByText(/existing zero values/)).toBeVisible(); await approve()
      await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check()
      await page.screenshot({ path: testInfo.outputPath(`${engine}-identity-alter-review.png`) }); await apply(); await settle()
      await tableAction(page, identityTable, 'Alter table'); await editor.getByLabel('Schema operation').selectOption('drop-table')
      await review(); await approve(); await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check(); await apply(); await settle()
    }
    await tableAction(page, `${name}`, 'Alter table')
    await editor.getByLabel('Column 1 name').fill('new_value'); await editor.getByLabel('Column 1 nullable').check()
    if (engine === 'sqlite') {
      await expect(editor.getByText('SQLite cannot add a column with an expression default.', { exact: false })).toBeVisible()
      await editor.getByLabel('Column 1 default kind').selectOption('expression')
      await editor.getByLabel('Column 1 default expression').fill('4 + 5')
      await editor.getByRole('button', { name: 'Review SQL', exact: true }).click()
      await expect(editor.getByRole('alert')).toContainText('SQLite cannot add a column with an expression default')
      await editor.getByLabel('Column 1 default kind').selectOption('none')
    }
    await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/ALTER TABLE/); await approve(); await apply(); await settle()
    await tableAction(page, `${name}`, 'Object details')
    const details = page.getByRole('dialog', { name: 'Object details', exact: true })
    await expect(details.getByRole('table', { name: 'Columns', exact: true })).toContainText('new_value')
    await details.getByRole('button', { name: 'Close object details', exact: true }).click()
    await tableAction(page, `${name}`, 'Alter table')
    await editor.getByLabel('Schema operation').selectOption('alter-column')
    await editor.getByLabel('Existing column').selectOption('new_value')
    await editor.getByLabel('Column change').selectOption('default')
    await editor.getByLabel('New column default kind').selectOption('number'); await editor.getByLabel('New column default value').fill('7')
    if (engine === 'sqlite') {
      await editor.getByRole('button', { name: 'Review SQL', exact: true }).click()
      await expect(editor.getByRole('alert')).toContainText('separate table migration')
      await editor.getByRole('button', { name: 'Close schema changes', exact: true }).click()
    } else {
      await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/DEFAULT 7/); await approve(); await apply(); await settle()
      // SQL Server rejects some type changes while a default constraint exists.
      // Remove and restore it through separately reviewed changes, never implicitly.
      if (['sqlserver','azure-sql'].includes(engine)) {
        await tableAction(page, `${name}`, 'Alter table')
        await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('new_value')
        await editor.getByLabel('Column change').selectOption('default'); await editor.getByLabel('New column default kind').selectOption('none')
        await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/DROP CONSTRAINT/); await approve(); await apply(); await settle()
      }
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('new_value')
      await editor.getByLabel('Column change').selectOption('type'); await editor.getByLabel('New column type').selectOption('bigint')
      await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/BIGINT|NUMBER\(19\)/)
      await approve(); await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
      await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check()
      await page.screenshot({ path: testInfo.outputPath(`${engine}-alter-column-review.png`) })
      await apply(); await settle()
      if (['sqlserver','azure-sql'].includes(engine)) {
        await tableAction(page, `${name}`, 'Alter table')
        await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('new_value')
        await editor.getByLabel('Column change').selectOption('default'); await editor.getByLabel('New column default kind').selectOption('number'); await editor.getByLabel('New column default value').fill('7')
        await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/DEFAULT 7/); await approve(); await apply(); await settle()
      }
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('new_value')
      await editor.getByLabel('Column change').selectOption('nullability'); await editor.getByLabel('New nullability').selectOption('required')
      await review(); await approve(); await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check(); await apply(); await settle()
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('alter-column'); await editor.getByLabel('Existing column').selectOption('new_value')
      await editor.getByLabel('Column change').selectOption('nullability'); await editor.getByLabel('New nullability').selectOption('nullable')
      await review(); await approve(); await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check()
      await apply(); await settle()
    }
    if (!['sqlite','duckdb'].includes(engine)) {
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('add-constraint')
      await editor.getByLabel('Constraint 1 kind').selectOption('foreign')
      await editor.getByLabel('Constraint 1 name').fill(name+'_other_fk')
      await editor.getByLabel('Constraint 1 column parent_id').check()
      const reference = editor.getByLabel('Constraint 1 referenced table')
      const referenceOption = reference.locator('option').filter({ hasText: name })
      await expect(referenceOption).toHaveCount(1)
      await reference.selectOption((await referenceOption.getAttribute('value'))!)
      await editor.getByLabel('Constraint 1 referenced column id').check()
      await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/FOREIGN KEY/)
      await editor.getByLabel('Constraint 1 kind').selectOption('check'); await expect(editor.getByLabel('Schema SQL preview')).toHaveCount(0)
      await editor.getByLabel('Constraint 1 name').fill(name+'_later')
      await editor.getByLabel('Constraint 1 expression').fill(`${q('parent_id')} > 0`)
      await review(); await approve(); await apply(); await settle()
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('replace-constraint')
      await editor.getByLabel('Existing constraint').selectOption({ label: `${name}_later · check` })
      await editor.getByLabel('Constraint 1 name').fill(name+'_later')
      await editor.getByLabel('Constraint 1 expression').fill(`${q('parent_id')} >= 1`)
      await review(); await approve()
      await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
      await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check()
      await apply(); await settle()
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Schema operation').selectOption('drop-constraint')
      const choices = editor.getByLabel('Existing constraint')
      await expect(choices.locator('option').filter({ hasText: name+'_later' })).toHaveCount(1)
      await choices.selectOption({ label: `${name}_later · check` })
      await review(); await approve()
      await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
      await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check()
      await apply(); await settle()
    }
    await tableAction(page, `${name}`, 'Alter table')
    await editor.getByLabel('Schema operation').selectOption('create-index')
    await editor.getByLabel('New object name').fill(name+'_ix')
    await editor.getByLabel('Index column id', { exact: true }).check()
    if (['mysql','mariadb'].includes(engine)) {
      await editor.getByLabel('Index column native_value', { exact: true }).check()
      await editor.getByLabel('Index prefix length native_value').fill('4')
    }
    const idKey = editor.getByLabel('Index column id', { exact: true })
    await expect(idKey).toHaveAttribute('aria-description', `Column 1 of ${['mysql','mariadb'].includes(engine) ? 2 : 1} in selected order`)
    await expect(idKey.locator('..')).toContainText('column 1')
    if (['mysql','mariadb'].includes(engine)) {
      const nativeKey = editor.getByLabel('Index column native_value', { exact: true })
      await expect(nativeKey).toHaveAttribute('aria-description', 'Column 2 of 2 in selected order')
      await expect(nativeKey.locator('..')).toContainText('column 2')
    }
    if (engine !== 'duckdb') await editor.getByLabel('Descending id', { exact: true }).check()
    if (['postgres','sqlserver','azure-sql'].includes(engine)) await editor.getByLabel('Include new_value', { exact: true }).check()
    if (['postgres','sqlite','sqlserver','azure-sql'].includes(engine)) await editor.getByLabel('Index predicate').fill(`${q('id')} > 0`)
    if (engine === 'postgres') await editor.getByLabel('Index method').selectOption('btree')
    if (['postgres','sqlite','duckdb','mysql','oracle'].includes(engine)) {
      await editor.getByRole('button', { name: 'Add expression key', exact: true }).click()
      await editor.getByLabel('Index expression 1', { exact: true }).fill(`${q('new_value')} + 1`)
      await editor.getByLabel('Index expression 1 position').selectOption('1')
    } else await expect(editor.getByRole('button', { name: 'Add expression key', exact: true })).toHaveCount(0)
    await review()
    if (['postgres','sqlite','duckdb','mysql','oracle'].includes(engine)) {
      await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/\+ 1/)
      await editor.getByLabel('Index expression 1', { exact: true }).fill(`${q('new_value')} + 2`); await expect(editor.getByLabel('Schema SQL preview')).toHaveCount(0)
      await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/\+ 2/)
    }
    if (['mysql','mariadb'].includes(engine)) {
      await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/`native_value`\(4\)/)
      await editor.getByLabel('Index prefix length native_value').fill('6'); await expect(editor.getByLabel('Schema SQL preview')).toHaveCount(0)
      await review(); await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/`native_value`\(6\)/)
    }
    if (engine !== 'duckdb') {
      await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/DESC/)
      await editor.getByLabel('Descending id', { exact: true }).uncheck(); await expect(editor.getByLabel('Schema SQL preview')).toHaveCount(0)
      await editor.getByLabel('Descending id', { exact: true }).check(); await review()
    } else await expect(editor.getByLabel('Descending id', { exact: true })).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath(`${engine}-index-review.png`) })
    await approve(); await apply(); await settle()
    if (engine === 'postgres') {
      await tableAction(page, `${name}`, 'Alter table'); await editor.getByLabel('Schema operation').selectOption('create-index')
      await editor.getByLabel('New object name').fill(name+'_concurrent'); await editor.getByLabel('Index column id', { exact: true }).check()
      await editor.getByLabel('Create concurrently').check(); await review()
      await expect(editor.getByLabel('Schema SQL preview')).toHaveValue(/^CREATE INDEX CONCURRENTLY/)
      await editor.getByLabel('I reviewed this SQL and its target.', { exact: true }).check()
      await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
      await editor.getByLabel('I understand this runs outside a transaction and can leave an invalid index.', { exact: true }).check()
      await page.screenshot({ path: testInfo.outputPath('postgres-concurrent-index-review.png') })
      await editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true }).click()
      await expect(editor.getByRole('status')).toHaveText(/completed outside a transaction/, { timeout: metadataTimeout })
      await editor.getByRole('button', { name: 'Close schema changes', exact: true }).click()
      await expect(page.getByRole('button', { name: /^Run SQL/ })).toBeEnabled()
      await openSeparateQueryTab(page, 'local-test-only')
      await run(`BEGIN; LOCK TABLE public.${q(name)} IN SHARE MODE`)
      await page.getByRole('tab', { name: 'Untitled.sql', exact: true }).click()
      await tableAction(page, `${name}`, 'Alter table')
      await editor.getByLabel('Column 1 name').fill('cancelled_column'); await editor.getByLabel('Column 1 nullable').check()
      await review(); await approve(); await editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true }).click()
      await editor.getByRole('button', { name: 'Cancel schema change', exact: true }).click()
      await expect(editor.getByRole('alert').filter({ hasText: /rolled back|No schema SQL was executed/ })).toBeVisible()
      await editor.getByRole('button', { name: 'Close schema changes', exact: true }).click()
      await page.getByRole('tab', { name: 'Query 2.sql', exact: true }).click()
      await page.getByRole('button', { name: 'Rollback', exact: true }).click(); await expect(page.locator('.status-text')).toHaveText('Completed')
      await page.getByRole('tab', { name: 'Untitled.sql', exact: true }).click()
    }
    await tableAction(page, `${name}`, 'Alter table')
    await editor.getByLabel('Schema operation').selectOption('drop-table'); await review(); await approve()
    await verifyMigrationExport(app,page,engine,directory,testInfo,'change',true)
    await expect(editor.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
    await editor.getByLabel('I understand this can remove data or database safeguards.', { exact: true }).check()
    await apply(); await settle()
    await expect(tableNode(page, `${name}`)).toHaveCount(0)
  } finally { await app.evaluate(({ app }) => app.exit()).catch(() => {}); await app.close().catch(() => {}); rmSync(directory,{ recursive: true, force: true }) }
})

test('schema changes duckdb: reviewed index remains reachable across themes and zoom', async ({}, testInfo) => {
  test.setTimeout(180_000)
  test.skip(!(process.env.SQLCOMMANDER_TEST_DRIVERS ?? '').split(',').includes('duckdb'), 'DuckDB not selected by test runner')
  const directory = mkdtempSync(join(tmpdir(), 'dbcommander-schema-layout-'))
  const env: Record<string, string | undefined> = { ...process.env, SQLCOMMANDER_USER_DATA: directory }; delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ ...(process.env.SQLCOMMANDER_TEST_EXECUTABLE ? { executablePath: process.env.SQLCOMMANDER_TEST_EXECUTABLE } : { args: [resolve('.')] }), env: env as Record<string, string> })
  const page = await app.firstWindow()
  try {
    await waitForWorkspaceReady(page)
    await page.getByRole('button', { name: 'Connect database', exact: true }).click()
    const connection = page.getByRole('dialog')
    await connection.getByLabel('Database engine').selectOption('duckdb')
    await connection.getByLabel('Open mode').selectOption('memory')
    await connection.getByRole('button', { name: 'Connect', exact: true }).click(); await expect(connection).toBeHidden()
    const run = page.getByRole('button', { name: /^Run SQL/ })
    await expect(run).toBeEnabled(); await page.locator('.monaco-editor').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
    await page.keyboard.insertText('CREATE TABLE schema_layout (id INTEGER, amount INTEGER);')
    await page.keyboard.press('Escape'); await runWorkspaceSql(page); await expect(page.locator('.status-text')).toHaveText('Completed'); await expect(run).toBeEnabled()
    await expect(tableNode(page, 'schema_layout')).toBeVisible({ timeout: 30000 })
    for (const theme of ['dark', 'light'] as const) {
      await page.getByRole('button', { name: 'Workspace', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Preferences', exact: true }).click()
      const settings = page.getByRole('dialog', { name: 'Preferences', exact: true })
      await settings.getByLabel('Appearance', { exact: true }).selectOption(theme)
      await settings.getByRole('button', { name: 'Apply settings', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      for (const { width, height, zoom, name } of [
        { width: 1440, height: 940, zoom: 1, name: 'wide' },
        { width: 1024, height: 700, zoom: 1.25, name: 'compact-125' },
        { width: 1024, height: 700, zoom: 2, name: 'compact-200' }
      ]) {
        await app.evaluate(({ BrowserWindow }, value) => { const window = BrowserWindow.getAllWindows()[0]; window.setContentSize(value.width, value.height); window.webContents.setZoomFactor(value.zoom) }, { width, height, zoom })
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(Math.round(width / zoom))
        await tableAction(page, 'schema_layout', 'Alter table')
        const dialog = page.getByRole('dialog', { name: 'Schema changes', exact: true })
        await expect.poll(() => dialog.evaluate(element => {
          const rect = element.getBoundingClientRect()
          return rect.left >= 0 && rect.right <= window.innerWidth
        })).toBe(true)
        await expect(dialog.getByRole('button', { name: 'Close schema changes', exact: true })).toBeInViewport({ ratio: 1 })
        await dialog.getByLabel('Schema operation').selectOption('create-index')
        await dialog.getByLabel('New object name').fill('layout_index')
        await dialog.getByLabel('Index column id', { exact: true }).check()
        await dialog.getByRole('button', { name: 'Add expression key', exact: true }).click()
        await dialog.getByLabel('Index expression 1', { exact: true }).fill('amount + 1')
        await dialog.getByLabel('Index expression 1 position').selectOption('1')
        const capture = async (path: string) => {
          const data = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
          writeFileSync(testInfo.outputPath(path), Buffer.from(data, 'base64'))
        }
        await capture(`schema-index-${theme}-${name}.png`)
        await dialog.getByRole('button', { name: 'Review SQL', exact: true }).click()
        const heading = dialog.getByRole('heading', { name: 'Review SQL', exact: true }), preview = dialog.getByLabel('Schema SQL preview')
        await expect(heading).toBeFocused(); await expect(heading).toBeInViewport({ ratio: 1 })
        await expect.poll(() => heading.evaluate(element => {
          const header = element.closest('.schema-editor')?.querySelector('.dialog-heading')
          return Boolean(header && element.getBoundingClientRect().top >= header.getBoundingClientRect().bottom)
        })).toBe(true)
        await expect(preview).toHaveValue(/CREATE INDEX.*amount.*\+ 1/)
        await capture(`schema-review-${theme}-${name}.png`)
        await preview.scrollIntoViewIfNeeded(); await expect(preview).toBeInViewport()
        await expect(dialog.getByRole('button', { name: 'Apply reviewed SQL', exact: true })).toBeDisabled()
        await preview.focus(); await page.keyboard.press('Tab')
        const copy = dialog.getByRole('button', { name: 'Copy SQL', exact: true })
        await expect(copy).toBeFocused(); await expect(copy).toBeInViewport({ ratio: 1 })
        await page.keyboard.press('Tab'); await expect(dialog.getByRole('button', { name: 'Save SQL', exact: true })).toBeFocused()
        await page.keyboard.press('Tab'); await expect(dialog.getByLabel('I reviewed this SQL and its target.', { exact: true })).toBeFocused()
        await dialog.getByRole('button', { name: 'Close schema changes', exact: true }).click()
      }
    }
  } finally {
    await app.evaluate(({ app }) => app.exit()).catch(() => {}); await app.close().catch(() => {}); rmSync(directory, { recursive: true, force: true })
  }
})
