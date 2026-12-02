# Play Together (`play-together`)

Multi-slot (1–4) virtual Xbox 360 gamepad passthrough for Sable screen sharing.

## Architecture

- **`protocol.ts`**: Compact wire framing on LiveKit data topic `sable.play-together.v1`:
  - `0x11` reliable JSON control messages (`host_state`, `request_slot`, `cancel_request`, `release_slot`, `request_denied`).
  - `0x12` lossy 18-byte `GamepadInputFrame` (`slot`, `seq`, XInput `buttons`, `LT`, `RT`, `LX`, `LY`, `RX`, `RY`).
  - `0x13` lossy 6-byte `RumbleFrame` (`slot`, `largeMotor`, `smallMotor`, `ledNumber`, `flags`).
- **`gamepad-poller.ts`**: Browser Gamepad API device tracking, standard-layout quantization (with Y-axis inversion to XInput and 4% deadzone), 120 Hz change-driven + 100 ms heartbeat emission, and dual-rumble vibration playback.
- **`play-together-session.svelte.ts`**: Reactive Svelte 5 host/guest state machine bound to `CallSession` (`CallView`, `CallParticipantTile`, desktop Voice Overlay, and global panic-revoke shortcut).
- **`PlayTogetherSettings.svelte`**: Settings row under **Calls → Screen sharing** for 1-click ViGEmBus driver install (Windows) and guest vibration toggle.
- **`PlayTogetherHostPopover.svelte`**: Host slot assignment (`P1`–`P4`), request approval, auto-accept, and revoke-all popover in `CallControls`.
- **`PlayTogetherGuestControls.svelte`**: Viewer-side Request/Cancel/Release, physical gamepad picker, and rumble mute controls on watched screen shares.
