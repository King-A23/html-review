/* Exercise the same disclosure as users before accessing backup controls. */
export async function ensureBackup(page) {
  const menu = page.locator('#backup-menu');
  if (!await menu.evaluate(node => node.open && node.querySelector('.backup-panel').dataset.motion !== 'closing')) await menu.locator('summary').click();
  await menu.locator('.backup-panel[data-motion=open]').waitFor({state: 'visible'});
}

export async function openAnnotationData(page) {
  await ensureBackup(page);
  await page.locator('#data-button').click();
  await page.locator('#data-dialog[data-motion=open]').waitFor({state: 'visible'});
}
