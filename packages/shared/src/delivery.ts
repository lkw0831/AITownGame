export const RIDER_RESIDENT_ID = 'res_lu_fei';
export const MAX_ACTIVE_ORDERS_PER_ACCOUNT = 2;
export const MAX_GLOBAL_ACTIVE_ORDERS = 8;
export const DELIVERY_NOTE_MAX_LEN = 40;
export const DELIVERY_PICKUP_WAIT_MS = 15_000;
export const DELIVERY_DROPOFF_WAIT_MS = 7_000;
export const DELIVERY_REPATH_INTERVAL_MS = 2000;
export const DELIVERY_TIMEOUT_MS = 150_000;
export const DELIVERY_ARRIVE_RADIUS_PX = 76;
export const DELIVERY_REPATH_DRIFT_PX = 120;
/** ~6.5 m/s neighborhood e-scooter speed relative to 1.4 m/s adult walking baseline. */
export const RIDER_SCOOTER_SPEED_SCALE = 4.65;

export type DeliveryItemId =
  | 'egg_waffle'
  | 'chuanchuan'
  | 'fresh_cake'
  | 'bingfen'
  | 'jasmine_tea';

export type DeliveryRecipientKind = 'player' | 'resident';
export type DeliveryOrderStatus = 'queued' | 'picking_up' | 'delivering' | 'delivered';

export interface DeliveryMenuItem {
  id: DeliveryItemId;
  name: string;
  subtitle: string;
  priceYuan: number;
  merchantName: string;
  pickupLandmarkId?: string;
  pickupPropId?: string;
}

export interface DeliveryOrder {
  id: string;
  itemId: DeliveryItemId;
  itemName: string;
  priceYuan: number;
  merchantName: string;
  orderedByKind: 'player' | 'resident';
  orderedById: string;
  orderedByName: string;
  recipientKind: DeliveryRecipientKind;
  recipientId: string;
  recipientName: string;
  note: string;
  status: DeliveryOrderStatus;
  queuePosition?: number;
  acknowledged: boolean;
  createdAt: number;
  deliveredAt: number | null;
}

export interface DeliveryReceivedPayload {
  order: DeliveryOrder;
  isSelf: boolean;
}

export const DELIVERY_MENU: DeliveryMenuItem[] = [
  {
    id: 'egg_waffle',
    name: '成都蛋烘糕',
    subtitle: '奶油肉松 + 芝麻白糖双拼',
    priceYuan: 8,
    merchantName: '玉林综合市场口小吃摊',
    pickupPropId: 'prop_snack_market',
  },
  {
    id: 'chuanchuan',
    name: '玉林冷锅串串',
    subtitle: '微辣红油 · 牛肉郡肝土豆片',
    priceYuan: 18,
    merchantName: '玉林四巷口冷锅串串摊',
    pickupPropId: 'prop_snack_lane4',
  },
  {
    id: 'fresh_cake',
    name: '现烤肉松小蛋糕',
    subtitle: '松软戚风 · 咸甜海苔肉松',
    priceYuan: 16,
    merchantName: '玉林生活广场永辉烘焙坊',
    pickupLandmarkId: 'lm_mall_1f_supermarket',
  },
  {
    id: 'bingfen',
    name: '手搓红糖冰粉',
    subtitle: '醪糟小圆子 + 花生碎葡萄干',
    priceYuan: 9,
    merchantName: '冰粉小宝三轮车',
    pickupLandmarkId: 'lm_bingfen_stall',
  },
  {
    id: 'jasmine_tea',
    name: '碧潭飘雪花茶',
    subtitle: '老王现泡 · 冰镇/热饮皆巴适',
    priceYuan: 12,
    merchantName: '关爱苑老王茶馆',
    pickupLandmarkId: 'lm_teahouse_mj1',
  },
];

export function getDeliveryMenuItem(id: string): DeliveryMenuItem | undefined {
  return DELIVERY_MENU.find((m) => m.id === id);
}
