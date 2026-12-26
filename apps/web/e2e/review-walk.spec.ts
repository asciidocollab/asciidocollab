import { test, expect, type Page } from '@playwright/test';
import { COLLAB_EDIT_TEST_TIMEOUT, createAdocFile, editorContent, openFile, openProject, waitCollabSynced } from './helpers/editor';
import { pickOption } from './helpers/select';
import { commentOnPassage, ensureCommentsPanelOpen, selectLineWithText } from './helpers/review';
import { cleanupProject, createProject } from './helpers/test-project';
import { ensureTestUser, loginAdminViaApi } from './helpers/test-user';

/** The card selected in the comments panel, of a comment or of a suggestion. */
function selected(page: Page) {
  return page.getByTestId('comment-rail').locator('[data-active="true"]');
}

test('the Review tab goes through every task and suggestion of the project, and decides on all suggestions', async ({ page }) => {
  test.setTimeout(COLLAB_EDIT_TEST_TIMEOUT);
  await ensureTestUser();
  await loginAdminViaApi(page);
  const projectId = await createProject(page, `Review Walk ${Date.now()}`);
  try {
    await createAdocFile(page, projectId, 'cleaning.adoc', '= Cleaning\n\nRinse the pot every day.\n');
    await createAdocFile(page, projectId, 'nothing.adoc', '= Nothing\n\nNobody wrote about this.\n');
    await createAdocFile(page, projectId, 'using.adoc', '= Using\n\nPress the big button.\n\nWait for the light.\n');
    await openProject(page, projectId);

    const suggest = async (passage: string, text: string) => {
      await selectLineWithText(page, passage);
      await page.getByRole('tab', { name: 'Review', exact: true }).click();
      await page.getByRole('button', { name: 'Suggest a change', exact: true }).click();
      const field = page.getByLabel('Suggested text');
      await expect(field).toHaveValue(passage);
      await field.fill(text);
      await page.getByTestId('suggestion-composer-submit').click();
      await expect(page.getByTestId('suggestion-composer')).toHaveCount(0);
    };

    await openFile(page, 'cleaning.adoc', 'Rinse');
    await waitCollabSynced(page);
    await suggest('Rinse the pot every day.', 'Rinse the pot after use.');
    await openFile(page, 'using.adoc', 'Press');
    await waitCollabSynced(page);
    await ensureCommentsPanelOpen(page);
    await commentOnPassage(page, 'Press the big button.', 'Which one is it?');
    await page.getByTestId('comment-rail').getByTestId('task-controls-convert').click();
    await expect(page.getByTestId('comment-rail').getByTestId('task-controls-status')).toBeVisible();
    await suggest('Press the big button.', 'Press the red button.');
    await suggest('Wait for the light.', 'Wait for the green light.');

    const next = page.getByRole('button', { name: 'Next', exact: true });
    // The one just written is selected, so the steps go on from it.
    await expect(selected(page)).toContainText('green');
    const previous = page.getByRole('button', { name: 'Previous', exact: true });
    await previous.click();
    await expect(selected(page)).toContainText('red');
    await previous.click();
    await expect(selected(page)).toContainText('Which one is it?');
    await next.press('Enter');
    await expect(selected(page)).toContainText('red');

    // Accepting takes the selected one away; the next step goes on from where it was, not from an end of the file.
    await selected(page).getByRole('button', { name: 'Accept suggestion' }).click();
    await expect(editorContent(page)).toContainText('Press the red button.');
    await next.click();
    await expect(selected(page)).toContainText('green');

    // Past the last one the walk starts again in the first file, over the one without any, and keeps the focus.
    await next.press('Enter');
    await expect(editorContent(page)).toContainText('Rinse the pot');
    await expect(selected(page)).toContainText('after');
    await expect(next).toBeFocused();
    await previous.click();
    await expect(editorContent(page)).toContainText('Press the red button.');
    await expect(selected(page)).toContainText('green');

    // With only tasks chosen the walk passes over the suggestions, and the panel lists no others.
    const toolbar = page.getByRole('toolbar', { name: 'Review tools' });
    const show = toolbar.getByRole('combobox', { name: 'Show' });
    await pickOption(show, 'All tasks');
    await next.click();
    await expect(selected(page)).toContainText('Which one is it?');
    await expect(page.getByTestId('comment-rail').getByTestId('suggestion-card')).toHaveCount(0);
    await pickOption(show, 'My tasks');
    await next.click();
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    await pickOption(show, 'Everything');

    await page.getByRole('button', { name: 'Accept all', exact: true }).click();
    await page.getByRole('menuitem', { name: 'In the whole project' }).click();
    const list = page.getByRole('dialog', { name: 'Accept all suggestions in the whole project?' });
    await expect(list.getByTestId('suggestion-card')).toHaveCount(2);
    await list.getByRole('button', { name: 'Accept 2' }).click();
    await expect(page.getByTestId('suggestion-notice')).toContainText('2 suggestions applied.');
    await expect(editorContent(page)).toContainText('Wait for the green light.');
    await openFile(page, 'cleaning.adoc', 'Rinse the pot after use.');

    await suggest('Rinse the pot after use.', 'Rinse it.');
    await page.getByRole('button', { name: 'Reject all', exact: true }).click();
    await page.getByRole('menuitem', { name: 'In this file (1)' }).click();
    await page.getByRole('dialog', { name: 'Reject all suggestions in this file?' }).getByRole('button', { name: 'Reject 1' }).click();
    await expect(page.getByTestId('suggestion-notice')).toContainText('1 suggestion rejected.');
    await expect(editorContent(page)).toContainText('Rinse the pot after use.');
  } finally {
    await cleanupProject(page, projectId);
  }
});
