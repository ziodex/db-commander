import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { enterWorkspaceSql, resizeWorkspace, waitForConnectionIdle, waitForWorkspaceReady } from './workspace-ready'

test('changing SQL requires confirmation by default and the opt-out survives restart', async ({}, info) => {
  const directory = mkdtempSync(join(tmpdir(), 'dbcommander-query-confirmation-'))
  const env: NodeJS.ProcessEnv = { ...process.env, SQLCOMMANDER_USER_DATA: directory }
  delete env.ELECTRON_RUN_AS_NODE
  let app: ElectronApplication | undefined
  async function launch() {
    app = await electron.launch({
      ...(process.env.SQLCOMMANDER_TEST_EXECUTABLE ? { executablePath: process.env.SQLCOMMANDER_TEST_EXECUTABLE } : { args: [resolve('.')] }), env: env as Record<string, string>
    })
    const page = await app.firstWindow()
    await waitForWorkspaceReady(page)
    await page.getByRole('button', { name: 'Connect database', exact: true }).click()
    const connection = page.getByRole('dialog')
    await connection.getByLabel('Database engine').selectOption('sqlite')
    await connection.getByLabel('Open mode').selectOption('memory')
    await connection.getByRole('button', { name: 'Connect', exact: true }).click()
    await expect(connection).toBeHidden()
    await waitForConnectionIdle(page)
    return page
  }
  const run = (page: Page) => page.getByRole('button', { name: /^Run SQL/ })
  const warning = (page: Page) => page.getByRole('alertdialog', { name: 'Run SQL that may change the database?' })
  const history = (page: Page) => page.evaluate(() => window.dbCommander.history())
  async function capture(page: Page, name: string) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    writeFileSync(info.outputPath(name), await app!.evaluate(async ({ BrowserWindow }) =>
      (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG()))
  }
  try {
    let page = await launch()
    await enterWorkspaceSql(page, "CREATE TABLE accounts (balance INTEGER); SELECT 'ready';")
    await run(page).click()
    const dialog = warning(page)
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
    await expect(dialog).toContainText('SQLite')
    expect(await history(page)).toHaveLength(0)
    await capture(page, 'query-change-dark.png')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(run(page)).toBeFocused()
    expect(await history(page)).toHaveLength(0)

    await run(page).click()
    await dialog.getByRole('button', { name: 'Run SQL', exact: true }).click()
    await expect(page.locator('.status-text')).toHaveText('Completed')
    await waitForConnectionIdle(page)

    await enterWorkspaceSql(page, 'INSERT INTO accounts VALUES (:value);\nSELECT 42 AS result;')
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.press(`${modifier}+Shift+Enter`)
    const result = page.locator('[data-result-row="0"][data-result-column="0"]')
    await expect(result).toHaveText('42')
    await expect(dialog).toBeHidden()
    await waitForConnectionIdle(page)

    await enterWorkspaceSql(page, 'INSERT INTO accounts VALUES (:value);\nSELECT 43 AS result;')
    for (let index = 0; index < 'SELECT 43 AS result;'.length; index++) await page.keyboard.press('Shift+ArrowLeft')
    await run(page).click()
    await expect(result).toHaveText('43')
    await expect(dialog).toBeHidden()
    await waitForConnectionIdle(page)

    await enterWorkspaceSql(page, 'SELECT 1;\nDELETE FROM accounts;')
    await page.getByRole('button', { name: 'Query tools', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Run entire script', exact: true }).click()
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await enterWorkspaceSql(page, 'INSERT INTO accounts VALUES (:value);')
    await run(page).click()
    const parameters = page.getByRole('dialog', { name: 'Query parameters' })
    await parameters.getByLabel('Value for value').fill('7')
    await parameters.getByRole('button', { name: 'Run with parameters', exact: true }).click()
    await dialog.getByRole('button', { name: 'Run SQL', exact: true }).click()
    await expect(page.locator('.status-text')).toHaveText('Completed')
    await waitForConnectionIdle(page)

    await page.getByRole('button', { name: 'Application preferences', exact: true }).click()
    const preferences = page.getByRole('dialog', { name: 'Preferences' })
    await preferences.getByLabel('Appearance', { exact: true }).selectOption('light')
    await preferences.getByRole('tab', { name: 'Execution', exact: true }).click()
    const setting = preferences.getByRole('checkbox', { name: 'Confirm before running SQL that may change the database' })
    await expect(setting).toBeChecked()
    await setting.uncheck()
    await preferences.getByRole('button', { name: 'Apply settings', exact: true }).click()
    await expect(preferences).toBeHidden()
    await app!.close(); app = undefined

    page = await launch()
    await enterWorkspaceSql(page, 'CREATE TABLE after_restart (id INTEGER);')
    await run(page).click()
    await expect(page.locator('.status-text')).toHaveText('Completed')
    await expect(warning(page)).toBeHidden()
    await resizeWorkspace(app!, page, 1024, 700, 1.5)
    await page.getByRole('button', { name: 'Application preferences', exact: true }).click()
    const reopened = page.getByRole('dialog', { name: 'Preferences' })
    await reopened.getByRole('tab', { name: 'Execution', exact: true }).click()
    await expect(reopened.getByRole('checkbox', { name: 'Confirm before running SQL that may change the database' })).not.toBeChecked()
    await capture(page, 'execution-preferences-light.png')
  } finally {
    await app?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
