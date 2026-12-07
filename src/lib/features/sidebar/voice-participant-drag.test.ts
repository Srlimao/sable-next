// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDragList } from '#lib/ui/drag-list.js';

import {
  createVoiceParticipantDrag,
  type VoiceParticipantDragItem,
} from './voice-participant-drag.js';

function dragEvent(type: string, clientY = 0, relatedTarget: EventTarget | null = null): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: 0 },
    clientY: { value: clientY },
    dataTransfer: {
      value: {
        setData: () => undefined,
        setDragImage: () => undefined,
        types: [],
        effectAllowed: '',
        dropEffect: '',
      },
    },
    relatedTarget: { value: relatedTarget, writable: true },
  });
  return event;
}

function mountNodes() {
  const scroll = document.createElement('div');
  scroll.style.overflowY = 'auto';
  const source = document.createElement('li');
  const targetRow = document.createElement('div');
  const targetList = document.createElement('ul');
  const sameRoomTarget = document.createElement('div');
  scroll.append(source, targetRow, targetList, sameRoomTarget);
  document.body.append(scroll);
  for (const el of [source, targetRow, targetList, sameRoomTarget]) {
    el.getBoundingClientRect = () =>
      ({ top: 0, left: 0, width: 100, right: 100, height: 40, bottom: 40 }) as unknown as DOMRect;
  }
  return { scroll, source, targetRow, targetList, sameRoomTarget };
}

describe('voice-participant-drag', () => {
  afterEach(() => {
    document.dispatchEvent(dragEvent('dragend'));
    document.body.replaceChildren();
  });

  it('tracks drag state, hover room, and invokes onDrop for another voice room', () => {
    const { source, targetRow } = mountNodes();
    const drag = createVoiceParticipantDrag();
    const draggingStates: Array<VoiceParticipantDragItem | null> = [];
    const hoverStates: Array<string | null> = [];
    const dropped: Array<{ source: VoiceParticipantDragItem; targetRoomId: string }> = [];

    const item = { roomId: '!voice-a:example.org', userId: '@alice:example.org' };
    const cleanups = [
      drag.draggable(item, (next) => draggingStates.push(next))(source),
      drag.dropTarget('!voice-b:example.org', {
        onHover: (roomId) => hoverStates.push(roomId),
        onDrop: (src, targetRoomId) => dropped.push({ source: src, targetRoomId }),
      })(targetRow),
    ];

    source.dispatchEvent(dragEvent('dragstart'));
    expect(draggingStates).toEqual([item]);

    targetRow.dispatchEvent(dragEvent('dragenter'));
    expect(hoverStates).toEqual(['!voice-b:example.org']);

    targetRow.dispatchEvent(dragEvent('drop'));
    expect(dropped).toEqual([{ source: item, targetRoomId: '!voice-b:example.org' }]);
    expect(hoverStates).toEqual(['!voice-b:example.org', null]);

    document.dispatchEvent(dragEvent('dragend'));
    expect(draggingStates).toEqual([item, null]);

    for (const cleanup of cleanups) cleanup?.();
  });

  it('ignores drops onto the same room and drops rejected by canDrop', () => {
    const { source, sameRoomTarget, targetRow } = mountNodes();
    const drag = createVoiceParticipantDrag();
    const onHover = vi.fn();
    const onDrop = vi.fn();

    const item = { roomId: '!voice-a:example.org', userId: '@alice:example.org' };
    const cleanups = [
      drag.draggable(item, () => undefined)(source),
      drag.dropTarget('!voice-a:example.org', { onHover, onDrop })(sameRoomTarget),
      drag.dropTarget('!voice-b:example.org', {
        canDrop: () => false,
        onHover,
        onDrop,
      })(targetRow),
    ];

    source.dispatchEvent(dragEvent('dragstart'));
    sameRoomTarget.dispatchEvent(dragEvent('dragenter'));
    sameRoomTarget.dispatchEvent(dragEvent('drop'));
    targetRow.dispatchEvent(dragEvent('dragenter'));
    targetRow.dispatchEvent(dragEvent('drop'));

    expect(onHover).not.toHaveBeenCalled();
    expect(onDrop).not.toHaveBeenCalled();

    for (const cleanup of cleanups) cleanup?.();
  });

  it('does not flicker hover off when moving from row to participant list of the same room', () => {
    const { source, targetRow, targetList } = mountNodes();
    const drag = createVoiceParticipantDrag();
    const hoverStates: Array<string | null> = [];

    const item = { roomId: '!voice-a:example.org', userId: '@alice:example.org' };
    const cleanups = [
      drag.draggable(item, () => undefined)(source),
      drag.dropTarget('!voice-b:example.org', {
        onHover: (roomId) => hoverStates.push(roomId),
        onDrop: () => undefined,
      })(targetRow),
      drag.dropTarget('!voice-b:example.org', {
        onHover: (roomId) => hoverStates.push(roomId),
        onDrop: () => undefined,
      })(targetList),
    ];

    source.dispatchEvent(dragEvent('dragstart'));
    targetRow.dispatchEvent(dragEvent('dragenter'));
    targetList.dispatchEvent(dragEvent('dragenter'));
    targetRow.dispatchEvent(dragEvent('dragleave', 0, targetList));

    // hoveredNode moved to targetList, so hover remains on !voice-b:example.org after targetRow's dragleave.
    expect(hoverStates.at(-1)).toBe('!voice-b:example.org');

    targetList.dispatchEvent(dragEvent('dragleave'));
    expect(hoverStates.at(-1)).toBeNull();

    for (const cleanup of cleanups) cleanup?.();
  });

  it('ignores drags originating from createDragList', () => {
    const { source, targetRow } = mountNodes();
    const otherDrag = createDragList<string>((a, b) => a === b);
    const voiceDrag = createVoiceParticipantDrag();
    const onHover = vi.fn();
    const onDrop = vi.fn();

    const cleanups = [
      otherDrag.draggable('!space-1', () => undefined)(source),
      voiceDrag.dropTarget('!voice-b:example.org', { onHover, onDrop })(targetRow),
    ];

    source.dispatchEvent(dragEvent('dragstart'));
    targetRow.dispatchEvent(dragEvent('dragenter'));
    targetRow.dispatchEvent(dragEvent('drop'));

    expect(onHover).not.toHaveBeenCalled();
    expect(onDrop).not.toHaveBeenCalled();

    for (const cleanup of cleanups) cleanup?.();
  });
});
