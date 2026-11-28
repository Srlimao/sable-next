<script lang="ts">
  import { Dialog } from 'bits-ui';
  import ArrowSquareOutIcon from 'phosphor-svelte/lib/ArrowSquareOutIcon';

  import { i18n } from '#lib/i18n.js';
  import {
    closeReleaseNotesDialog,
    desktopUpdate,
    installPendingUpdate,
  } from '#lib/platform/desktop-update.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogActions from '#lib/ui/primitives/DialogActions.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import LinkButton from '#lib/ui/primitives/LinkButton.svelte';

  import { sanitizeReleaseNotes } from './sanitize-release-notes.js';

  const update = $derived(desktopUpdate.update);
  const open = $derived(desktopUpdate.releaseNotesOpen && update !== null);
  const sanitizedNotes = $derived(sanitizeReleaseNotes(update?.notes));
  const versionLabel = $derived(
    update ? (update.version.startsWith('v') ? update.version : `v${update.version}`) : ''
  );
  const showReleaseName = $derived(
    Boolean(
      update?.releaseName &&
      update.releaseName !== update.version &&
      update.releaseName !== versionLabel
    )
  );

  function handleOpenChange(next: boolean): void {
    if (!next) closeReleaseNotesDialog();
  }

  function confirmInstall(): void {
    closeReleaseNotesDialog();
    void installPendingUpdate();
  }
</script>

<DialogFrame
  {open}
  onOpenChange={handleOpenChange}
  variant="verification"
  contentStyle="--dialog-max-width: 38rem"
  label={i18n.t('settings.updateReleaseNotesTitle')}
  onConfirm={confirmInstall}
>
  {#if update}
    <div class="release-notes-dialog">
      <header class="release-notes-header">
        <div class="release-notes-heading">
          <div class="release-notes-title-row">
            <Dialog.Title class="release-notes-title">
              {i18n.t('settings.updateReleaseNotesTitle')}
            </Dialog.Title>
            <span class="version-badge">{versionLabel}</span>
          </div>
          <Dialog.Description class="release-notes-subtitle">
            {showReleaseName
              ? update.releaseName
              : i18n.t('settings.updateReleaseNotesSubtitle', { version: update.version })}
          </Dialog.Description>
        </div>
        {#if update.releaseUrl}
          <LinkButton
            href={update.releaseUrl}
            target="_blank"
            rel="noopener noreferrer"
            variant="ghost"
            size="small"
          >
            {i18n.t('settings.updateReleaseNotesViewOnGitHub')}
            <ArrowSquareOutIcon aria-hidden="true" />
          </LinkButton>
        {/if}
      </header>

      <div class="release-notes-body">
        {#if sanitizedNotes}
          <div class="release-notes-content" dir="auto">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html sanitizedNotes}
          </div>
        {:else}
          <p class="release-notes-empty">{i18n.t('settings.updateReleaseNotesEmpty')}</p>
        {/if}
      </div>

      <DialogActions>
        <Button type="button" variant="ghost" onclick={closeReleaseNotesDialog}>
          {i18n.t('common.cancel')}
        </Button>
        <Button type="submit" variant="success">
          {i18n.t('settings.updateReleaseNotesConfirm')}
        </Button>
      </DialogActions>
    </div>
  {/if}
</DialogFrame>

<style>
  .release-notes-dialog {
    display: grid;
    gap: var(--space-300);
    max-width: 100%;
    width: min(35rem, calc(100vw - 2rem));
  }

  .release-notes-header {
    align-items: flex-start;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
    justify-content: space-between;
  }

  .release-notes-heading {
    display: grid;
    gap: var(--space-100);
    min-width: 0;
  }

  .release-notes-title-row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
  }

  :global(.release-notes-title) {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
  }

  .version-badge {
    background: var(--primary-container);
    border: var(--border-width) solid var(--primary-container-line);
    border-radius: var(--radius-pill);
    color: var(--primary-on-container);
    font-family: var(--font-family-mono);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    padding: 0 var(--space-200);
  }

  :global(.release-notes-subtitle) {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    line-height: var(--line-height-body);
    margin: 0;
  }

  .release-notes-body {
    background: var(--bg-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    max-height: min(55dvh, 28rem);
    overflow-y: auto;
    padding: var(--space-300);
  }

  .release-notes-empty {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
  }

  .release-notes-content {
    color: var(--surface-on-container);
    font-size: var(--font-size-small);
    line-height: var(--line-height-body);
    overflow-wrap: anywhere;
  }

  .release-notes-content :global(:first-child) {
    margin-top: 0;
  }

  .release-notes-content :global(:last-child) {
    margin-bottom: 0;
  }

  .release-notes-content :global(h1),
  .release-notes-content :global(h2),
  .release-notes-content :global(h3),
  .release-notes-content :global(h4),
  .release-notes-content :global(h5),
  .release-notes-content :global(h6) {
    font-weight: var(--font-weight-bold);
    line-height: var(--line-height-heading);
    margin: var(--space-300) 0 var(--space-100);
  }

  .release-notes-content :global(h1),
  .release-notes-content :global(h2) {
    font-size: var(--font-size-subheading);
  }

  .release-notes-content :global(h3),
  .release-notes-content :global(h4),
  .release-notes-content :global(h5),
  .release-notes-content :global(h6) {
    font-size: inherit;
  }

  .release-notes-content :global(p) {
    margin: var(--space-200) 0;
  }

  .release-notes-content :global(ul),
  .release-notes-content :global(ol) {
    margin: var(--space-200) 0;
    padding-inline-start: var(--space-500);
  }

  .release-notes-content :global(li + li) {
    margin-top: var(--space-100);
  }

  .release-notes-content :global(a) {
    color: var(--primary-main);
    text-decoration: var(--link-decoration);
  }

  .release-notes-content :global(a:hover) {
    text-decoration: underline;
  }

  .release-notes-content :global(blockquote) {
    border-inline-start: calc(var(--border-width) * 2) solid var(--surface-var-container-line);
    color: var(--surface-var-on-container);
    margin: var(--space-200) 0;
    padding-inline-start: var(--space-200);
  }

  .release-notes-content :global(code:not(pre code)) {
    background: var(--surface-var-container);
    border: var(--border-width) solid var(--surface-var-container-line);
    border-radius: var(--radii-300);
    color: var(--surface-var-on-container);
    font-family: var(--font-family-mono);
    font-size: var(--font-size-x-small);
    padding: 0 var(--space-100);
  }

  .release-notes-content :global(pre) {
    background: var(--surface-var-container);
    border: var(--border-width) solid var(--surface-var-container-line);
    border-radius: var(--radius);
    direction: ltr;
    margin: var(--space-200) 0;
    overflow-x: auto;
    padding: var(--space-200);
  }

  .release-notes-content :global(pre code) {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-x-small);
  }

  .release-notes-content :global(hr) {
    border: 0;
    border-top: var(--border-width) solid var(--surface-container-line);
    margin: var(--space-300) 0;
  }

  .release-notes-content :global(table) {
    border-collapse: collapse;
    margin: var(--space-200) 0;
    width: 100%;
  }

  .release-notes-content :global(th),
  .release-notes-content :global(td) {
    border: var(--border-width) solid var(--surface-container-line);
    padding: var(--space-100) var(--space-200);
    text-align: start;
  }
</style>
