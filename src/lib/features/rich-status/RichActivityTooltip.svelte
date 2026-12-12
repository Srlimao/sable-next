<script lang="ts">
  import type { StatusView } from '#src/generated/protocol';
  import { i18n } from '#lib/i18n.js';
  import type { RichActivity } from '#lib/platform/rich-status-types.js';
  import { activityVerbKey, formatElapsedActivity } from '#lib/rooms/rich-activity.js';

  interface Props {
    activity: RichActivity;
    status?: StatusView | null;
  }

  let { activity, status = null }: Props = $props();

  let now = $state(Date.now());

  $effect(() => {
    if (!activity.startedAt) return;
    now = Date.now();
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  let activityText = $derived(i18n.t(activityVerbKey(activity.kind), { name: activity.name }));
  let elapsed = $derived(formatElapsedActivity(activity.startedAt, now));
  let statusPart = $derived(
    status ? [status.emoji, status.text].filter(Boolean).join(' ') : null
  );
  let tooltipText = $derived(
    [
      activityText,
      elapsed ? i18n.t('richStatus.elapsed', { time: elapsed }) : null,
      statusPart,
    ]
      .filter(Boolean)
      .join(' • ')
  );
</script>

{tooltipText}
