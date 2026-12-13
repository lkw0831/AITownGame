import { z } from 'zod';

export const BuildingPresetSchema = z.enum([
  'apt_old_3',
  'apt_highrise',
  'apt_guihua',
  'apt_wenxin',
  'office_tower',
  'mall_complex',
  'hotpot_restaurant',
  'yulin_market',
  'yulin_tavern',
  'yulin_scenery_shops',
  'yulin_school',
  'police_station',
  'bank',
  'hospital',
]);
export type BuildingPreset = z.infer<typeof BuildingPresetSchema>;

export const BuildingCategorySchema = z.enum([
  'low_rise_residential',
  'high_rise_residential',
  'office_building',
  'commercial_complex',
  'public_service',
]);
export type BuildingCategory = z.infer<typeof BuildingCategorySchema>;

export const PropPresetSchema = z.enum([
  // Trees & Chengdu plants (5 distinct species)
  'plane_tree',
  'ginkgo_tree',
  'ficus_tree',
  'bamboo_clump',
  'crape_myrtle',
  // Shrubs & flowerbed foliage (4 distinct varieties)
  'shrub_boxwood',
  'shrub_photinia',
  'shrub_bougainvillea',
  'shrub_fern',
  // Shared bicycles (Qingju green / Meituan yellow / HelloBike blue)
  'bike_qingju',
  'bike_meituan',
  'bike_hellobike',
  // Street life & civic infrastructure
  'bus_stop',
  'parcel_locker',
  'snack_cart',
  'trash_bin',
  'utility_box',
  'fire_hydrant',
  'vending_machine',
  'delivery_scooter',
  'fitness_walker',
  'mahjong_table',
  'bamboo_chair',
  'sun_umbrella',
  'bench',
  'stone_table',
  'dance_speaker',
  'ice_jelly_tricycle',
  'police_car',
  'bulletin_board',
  'street_lamp',
  'tea_stall',
  // Sichuan rooftop life
  'rooftop_water_tank',
  'rooftop_solar',
  'rooftop_veg_garden',
  'rooftop_ac_units',
  'custom',
]);
export type PropPreset = z.infer<typeof PropPresetSchema>;

export const ZoneKindSchema = z.enum([
  'road',
  'lane',
  'plaza',
  'teahouse_yard',
  'sidewalk',
  'school_track',
  'basketball_court',
  'fitness_square',
  'courtyard',
]);
export type ZoneKind = z.infer<typeof ZoneKindSchema>;

export const FacingSchema = z.enum(['up', 'down', 'left', 'right']);
export type Facing = z.infer<typeof FacingSchema>;

export const InteractionTypeSchema = z.enum([
  'walk',
  'seat',
  'counter',
  'bed',
  'mahjong',
]);
export type InteractionType = z.infer<typeof InteractionTypeSchema>;

export const PointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});
export type Point = z.infer<typeof PointSchema>;

export const RelativeRectSchema = z.object({
  offsetX: z.number().finite(),
  offsetY: z.number().finite(),
  w: z.number().positive(),
  h: z.number().positive(),
});
export type RelativeRect = z.infer<typeof RelativeRectSchema>;

export const ZoneSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: ZoneKindSchema,
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().positive(),
  h: z.number().positive(),
  polygon: z.array(PointSchema).min(3).optional(),
});
export type Zone = z.infer<typeof ZoneSchema>;

export const BuildingTexturesSchema = z.object({
  exterior: z.string().nullable(),
  interior: z.string().nullable(),
  nightGlow: z.string().nullable(),
});
export type BuildingTextures = z.infer<typeof BuildingTexturesSchema>;

export const BuildingSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  preset: BuildingPresetSchema,
  category: BuildingCategorySchema,
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().positive(),
  height: z.number().positive(),
  scale: z.number().min(0.2).max(3.0),
  floors: z.array(z.number().int().min(1).max(3)).min(1),
  occlusionBaselineOffsetY: z.number().finite(),
  hasInteriorCutaway: z.boolean(),
  enterable: z.boolean().default(true),
  compoundId: z.string().nullable().optional(),
  cutawayTriggerRect: RelativeRectSchema,
  floorBounds: z.record(z.string(), RelativeRectSchema),
  basePolygon: z.array(PointSchema).min(3).optional(),
  textures: BuildingTexturesSchema,
});
export type Building = z.infer<typeof BuildingSchema>;

export const PropSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  preset: PropPresetSchema,
  buildingId: z.string().nullable(),
  floor: z.number().int().min(1).max(3),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().positive(),
  height: z.number().positive(),
  scale: z.number().min(0.2).max(3.0),
  rotationDeg: z.number().finite().default(0),
  occlusionBaselineOffsetY: z.number().finite(),
  texture: z.string().nullable(),
  modelUrl: z.string().nullable().optional(),
  footprintMeters: z
    .object({
      u: z.number().positive(),
      w: z.number().positive(),
    })
    .optional(),
});
export type Prop = z.infer<typeof PropSchema>;

export const CollisionPolygonSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  buildingId: z.string().nullable(),
  floor: z.number().int().min(1).max(3),
  points: z.array(PointSchema).min(3),
});
export type CollisionPolygon = z.infer<typeof CollisionPolygonSchema>;

export const LandmarkSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  buildingId: z.string().nullable(),
  floor: z.number().int().min(1).max(3),
  x: z.number().finite(),
  y: z.number().finite(),
  facing: FacingSchema,
  interactionType: InteractionTypeSchema,
  capacity: z.number().int().min(1).max(20),
});
export type Landmark = z.infer<typeof LandmarkSchema>;

export const PortalSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  buildingId: z.string().min(1),
  floor: z.number().int().min(1).max(3),
  x: z.number().finite(),
  y: z.number().finite(),
  radius: z.number().positive().default(38),
  targetPortalId: z.string().min(1),
});
export type Portal = z.infer<typeof PortalSchema>;

export const GlbLightboxSchema = z.object({
  id: z.string().min(1),
  nodeName: z.string().min(1),
  centerX: z.number().finite(),
  centerY: z.number().finite(),
  centerZ: z.number().finite(),
  sizeX: z.number().positive(),
  sizeY: z.number().positive(),
  sizeZ: z.number().positive(),
  facingYaw: z.number().finite(),
  boundShopName: z.string().min(1),
  boundBuildingId: z.string().nullable(),
});
export type GlbLightbox = z.infer<typeof GlbLightboxSchema>;

export const GlbSceneMetaSchema = z.object({
  slug: z.string().min(1),
  modelUrl: z.string().min(1),
  pxPerMeter: z.number().positive(),
  bounds: z.object({
    minX: z.number().finite(),
    maxX: z.number().finite(),
    minZ: z.number().finite(),
    maxZ: z.number().finite(),
  }),
  cellSizeMeters: z.number().positive(),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
  walkableBitsBase64: z.string().min(1),
  lightboxes: z.array(GlbLightboxSchema),
});
export type GlbSceneMeta = z.infer<typeof GlbSceneMetaSchema>;

export const TownMapMetaSchema = z.object({
  townName: z.string().min(1),
  version: z.string().min(1),
  canvasWidth: z.number().int().positive(),
  canvasHeight: z.number().int().positive(),
  humanReferenceHeightPx: z.number().positive(),
  navGridSizePx: z.number().int().min(8).max(64).default(24),
  avatarRadiusPx: z.number().positive().default(14),
  sceneMode: z.enum(['legacy', 'glb', 'diorama']).optional(),
  glbScene: GlbSceneMetaSchema.optional(),
});
export type TownMapMeta = z.infer<typeof TownMapMetaSchema>;

export const TownMapSchema = z.object({
  meta: TownMapMetaSchema,
  zones: z.array(ZoneSchema),
  buildings: z.array(BuildingSchema),
  props: z.array(PropSchema),
  collisionPolygons: z.array(CollisionPolygonSchema),
  landmarks: z.array(LandmarkSchema),
  portals: z.array(PortalSchema),
});
export type TownMap = z.infer<typeof TownMapSchema>;
