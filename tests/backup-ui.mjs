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

// A stage command can move between the toolbar and More during a review.
export async function revealCommand(page, id) {
  const control = page.locator('#' + id);
  if (!await control.isVisible()) {
    if (await control.evaluate(node => Boolean(node.closest('#backup-menu')))) await ensureBackup(page);
    else if (id === 'annotation-search') await page.locator('#annotation-search-toggle').click();
    else if (id === 'clear-recovery') await page.locator('#recovery-menu summary').click();
    else if (await page.locator('#workflow-details-toggle').getAttribute('aria-expanded') === 'false') {
      await page.locator('#workflow-details-toggle').click();
    }
  }
  await control.waitFor({state:'visible'});
  return control;
}

export async function clickCommand(page, id) {
  const control = await revealCommand(page, id);
  await control.click();
}
