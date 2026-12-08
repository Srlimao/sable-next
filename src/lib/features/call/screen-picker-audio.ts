import { i18n } from '#lib/i18n.js';
import type { ScreenShareCandidate } from '#lib/platform/electron.js';
import type { ScreenAudioChoice } from '#lib/platform/screen-audio-stream.js';

export interface ScreenPickerAudioMeta {
  disabled: boolean;
  label: string;
  hint: string;
}

export function screenPickerAudioMeta(
  selected: ScreenShareCandidate | undefined,
  shareAudio: boolean,
  nativeAudio: boolean,
  systemAudio: boolean
): ScreenPickerAudioMeta {
  const isWindow = selected?.id.startsWith('window:') ?? false;
  const disabled = !selected || selected.isSelf === true || (!isWindow && !systemAudio);
  const label =
    isWindow && nativeAudio
      ? i18n.t('call.screenPickerAudioWindow')
      : isWindow || !systemAudio
        ? i18n.t('call.screenPickerAudioFallback')
        : i18n.t('call.screenPickerAudioSystem');

  let hint: string;
  if (selected?.isSelf) hint = i18n.t('call.screenPickerAudioSelfHint');
  else if (!isWindow && !systemAudio) hint = i18n.t('call.screenPickerAudioScreenUnsupported');
  else if (!shareAudio) hint = i18n.t('call.screenPickerAudioOffHint');
  else if (isWindow) {
    hint = i18n.t(
      nativeAudio ? 'call.screenPickerAudioWindowHint' : 'call.screenPickerAudioFallbackHint'
    );
  } else {
    hint = i18n.t('call.screenPickerAudioSystemHint');
  }
  return { disabled, label, hint };
}

export function buildScreenAudioChoice(
  target: ScreenShareCandidate,
  shareAudio: boolean,
  systemAudio: boolean
): ScreenAudioChoice {
  const isWindow = target.id.startsWith('window:');
  if (!shareAudio || target.isSelf === true || (!isWindow && !systemAudio)) {
    return { kind: 'none' };
  }
  return isWindow
    ? { kind: 'window', sourceId: target.id, name: target.name }
    : { kind: 'system', exclude: [] };
}
