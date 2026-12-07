import type { Attachment } from 'svelte/attachments';
import { on } from 'svelte/events';
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';

export const VOICE_PARTICIPANT_DRAG_TYPE = 'application/x-sable-voice-participant';

export type VoiceParticipantDragItem = {
  roomId: string;
  userId: string;
};

export interface VoiceDropTargetOptions {
  canDrop?: (source: VoiceParticipantDragItem) => boolean;
  onHover: (roomId: string | null) => void;
  onDrop: (source: VoiceParticipantDragItem, targetRoomId: string) => void;
}

export interface VoiceParticipantDrag {
  draggable: (
    item: VoiceParticipantDragItem,
    onDragging: (dragged: VoiceParticipantDragItem | null) => void
  ) => Attachment<HTMLElement>;
  dropTarget: (roomId: string, options: VoiceDropTargetOptions) => Attachment<HTMLElement>;
  autoScroll: () => Attachment<HTMLElement>;
}

export function createVoiceParticipantDrag(): VoiceParticipantDrag {
  const owner = Symbol('voice-participant-drag');
  let activeSource: HTMLElement | null = null;
  let hoveredNode: HTMLElement | null = null;
  const belongs = (data: Record<string, unknown>): boolean =>
    data.owner === owner && data.available === true;

  return {
    draggable(item, onDragging) {
      return (node) => {
        const data = { owner, item, available: true };
        const stopMoveEffect = on(node, 'dragstart', (event) => {
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        });
        const finish = (): void => {
          if (activeSource !== node) return;
          activeSource = null;
          onDragging(null);
        };
        const release = draggable({
          element: node,
          getInitialData: () => data,
          getInitialDataForExternal: () => ({
            'text/plain': '',
            [VOICE_PARTICIPANT_DRAG_TYPE]: '',
          }),
          onGenerateDragPreview: () => {
            activeSource = node;
            onDragging(item);
          },
          onDrop: finish,
        });
        return () => {
          data.available = false;
          stopMoveEffect();
          release();
          finish();
        };
      };
    },

    dropTarget(roomId, options) {
      return (node) => {
        const clear = (): void => {
          if (hoveredNode !== node) return;
          hoveredNode = null;
          options.onHover(null);
        };
        const allows = (sourceData: Record<string, unknown>): boolean => {
          if (!belongs(sourceData)) return false;
          const source = sourceData.item as VoiceParticipantDragItem;
          return source.roomId !== roomId && (options.canDrop?.(source) ?? true);
        };
        const release = dropTargetForElements({
          element: node,
          canDrop: ({ source }) => allows(source.data),
          getDropEffect: () => 'move',
          onDragEnter: ({ source }) => {
            if (!allows(source.data)) return;
            hoveredNode = node;
            options.onHover(roomId);
          },
          onDragLeave: clear,
          onDrop: ({ source }) => {
            if (!allows(source.data)) {
              clear();
              return;
            }
            const item = source.data.item as VoiceParticipantDragItem;
            hoveredNode = null;
            options.onHover(null);
            options.onDrop(item, roomId);
          },
        });
        return () => {
          release();
          clear();
        };
      };
    },

    autoScroll() {
      return (node) =>
        autoScrollForElements({
          element: node,
          canScroll: ({ source }) => belongs(source.data),
          getAllowedAxis: () => 'vertical',
        });
    },
  };
}
