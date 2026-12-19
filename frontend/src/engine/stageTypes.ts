import type {
  ArcadeVenueId,
  InteractionSlot,
  PlayerPosture,
  Portal,
  ResidentSnapshot,
} from '@aitown/shared';

export type CameraViewMode = 'first_person' | 'third_person';

export interface FirstPersonHudState {
  headingDeg: number;
  pointerLocked: boolean;
}

export interface AvatarState {
  x: number;
  y: number;
  floor: number;
  facing: 'down' | 'up' | 'left' | 'right';
}

export type NearAction =
  | { kind: 'portal'; portal: Portal; label: string }
  | { kind: 'slot'; slot: InteractionSlot; label: string }
  | { kind: 'resident'; resident: ResidentSnapshot; label: string }
  | { kind: 'arcade'; venueId: ArcadeVenueId; label: string }
  | { kind: 'lift'; direction: 'up' | 'down'; label: string }
  | { kind: 'honor'; label: string }
  | { kind: 'bulletin'; label: string }
  | { kind: 'stand'; label: string }
  | null;

interface LocalMoveEvent {
  x: number;
  y: number;
  floor: number;
  yawRad: number;
  moving: boolean;
  sprinting: boolean;
  elevationM?: number;
  posture?: PlayerPosture;
  teleport?: boolean;
}

export interface StageCallbacks {
  onAvatarChange: (state: AvatarState) => void;
  onNearActionChange: (action: NearAction) => void;
  onToast: (message: string) => void;
  onLocalMove?: (move: LocalMoveEvent) => void;
  onPortalUse?: (portal: Portal) => void;
  onSitRequest?: (slotId: string) => void;
  onStandRequest?: () => void;
  onResidentInteract?: (resident: ResidentSnapshot) => void;
  onOpenArcade?: (venueId: ArcadeVenueId) => void;
  onOpenHonorBoard?: () => void;
  onOpenBulletinBoard?: () => void;
  onViewModeChange?: (mode: CameraViewMode) => void;
  onFirstPersonHudChange?: (hud: FirstPersonHudState) => void;
}
