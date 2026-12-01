import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

/**
 * Safari (WebKit). No admite COEP `credentialless`: con esa cabecera la página no queda aislada,
 * no hay `SharedArrayBuffer` y SQLite no arranca ("No se pudo abrir la base de datos").
 *
 * Usa un perfil persistente: en los contextos temporales de Playwright (como la navegación
 * privada de Safari) WebKit no ofrece OPFS.
 */
test('Safari: la página está aislada y abre la base de datos', async ({ playwright, baseURL }) => {
  // Arranca su propio navegador y la base de datos en frío.
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), 'lv-notes-webkit-'));
  const context = await playwright.webkit.launchPersistentContext(dir, { locale: 'es-ES' });
  const title = `Nota desde Safari ${Date.now()}`;
  try {
    const page = await context.newPage();
    await page.goto(baseURL!);
    // La presentación o, si WebKit conserva datos de otra ejecución, la lista de notas.
    const skip = page.getByTestId('onboarding-skip');
    await expect(skip.or(page.getByTestId('open-search'))).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
    if (await skip.isVisible()) await skip.click();

    // Crear una nota y que siga ahí al recargar (la base de datos de verdad, en OPFS).
    await page.goto(`${baseURL}/new`);
    await page.getByTestId('note-title').fill(title);
    await page.waitForTimeout(1000);
    await page.goto(baseURL!);
    await expect(page.getByText(title)).toBeVisible({ timeout: 30_000 });
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
