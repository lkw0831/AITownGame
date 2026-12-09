import type { AgeGroup, ResidentProfile } from '@aitown/shared';

export interface ProactiveTopicSeed {
  id: string;
  /** Optional resident whitelist (occupation/persona-specific topics). */
  residentIds?: string[];
  /** Optional age group filter when residentIds is omitted. */
  ageGroups?: AgeGroup[];
  /** Optional local hour window [startHour, endHour). */
  hours?: [number, number];
  /** Short category tag for diversity & prompts. */
  category: string;
  /** Concrete everyday prompt angle fed into the LLM. */
  angle: string;
  /** Natural offline fallback opener when LLM is unavailable. */
  fallbackBubbles: string[];
}

/**
 * Wide, everyday Chinese neighborhood + internet + occupation topic seeds.
 * Deliberately spans tech, banking, health, Xiaohongshu, Zhihu, short dramas,
 * household chores, pets, commutes, movies, and hotpot — NEVER repetitive food spam.
 */
export const PROACTIVE_TOPIC_SEEDS: ProactiveTopicSeed[] = [
  // --- Occupation & Domain-Specific ---
  {
    id: 'tech_backend_retry',
    residentIds: ['res_chen_hao'],
    category: '技术求助',
    angle: '刚排查一个接口超时重试导致重复写入的坑，吐槽两句顺便看看群里有没有懂代码的支个招',
    fallbackBubbles: ['刚被一个接口超时重试的 bug 硬控一小时，人麻了', '群里有写后端的朋友没？你们防重一般用幂等键还是直接上锁？'],
  },
  {
    id: 'tech_ai_tools',
    residentIds: ['res_chen_hao'],
    category: 'AI工具',
    angle: '吐槽刚让 AI 帮忙写代码结果它一本正经胡说八道，聊聊大家平时用 AI 工具踩过啥离谱坑',
    fallbackBubbles: ['离谱，刚才让 AI 帮我查个文档，它一本正经给我编了个不存在的 API', '你们平时用 AI 干活翻过车没？'],
  },
  {
    id: 'tech_hardware_upgrade',
    residentIds: ['res_chen_hao'],
    category: '数码硬件',
    angle: '纠结换新手机还是先换块电池，或者问大家家里路由器/宽带稳不稳',
    fallbackBubbles: ['你们最近家里宽带晚高峰卡不卡？', '我昨晚打游戏延迟飙到 200，在想要不要换个路由器'],
  },
  {
    id: 'bank_counter_service',
    residentIds: ['res_sun_ting'],
    category: '银行业务',
    angle: '温和提醒街坊最近农商行柜台哪会儿人少，问大家最近有没有要办定期转存、社保卡激活或者调转账限额的业务',
    fallbackBubbles: ['各位街坊，今天农商行柜台人不算多哈', '要是有想办定期转存、换社保卡或者调限额的可以顺路来，省得排队'],
  },
  {
    id: 'bank_rate_chat',
    residentIds: ['res_sun_ting'],
    category: '理财常识',
    angle: '聊起最近好多储户问存款利率和大额存单，顺口问问大家平时闲钱是怎么打理的（存定期还是放货币基金）',
    fallbackBubbles: ['最近来柜台问大额存单和定期利率的人特别多', '好奇问下大家平时手头有点闲钱，都习惯放哪儿呀？'],
  },
  {
    id: 'clinic_season_health',
    residentIds: ['res_li_daifu'],
    category: '养生提醒',
    angle: '看最近天气变化或街坊老熬夜，在群里念叨几句颈椎、湿气或换季防着凉，顺便问谁最近睡得不好',
    fallbackBubbles: ['这两天早晚温差大得很哦，群里年轻人莫仗着火力旺穿那么少', '有谁最近老觉得肩颈发僵或者睡不踏实的？'],
  },
  {
    id: 'police_scam_case',
    residentIds: ['res_zhou_pianjing'],
    category: '反诈便民',
    angle: '分享一个最近辖区听到的新诈骗套路（比如假客服退款或扫码领鸡蛋），顺便问大家最近有没有接到奇怪推销电话',
    fallbackBubbles: ['跟大家提个醒啊，最近冒充快递丢件理赔的电话又多起来了', '群里这几天有人接到这种奇怪电话没？千万别点陌生链接'],
  },
  {
    id: 'police_community_service',
    residentIds: ['res_zhou_pianjing'],
    category: '社区便民',
    angle: '问问大家最近有没有办居住证、换身份证或者反映电动车乱停放/路灯不亮的情况',
    fallbackBubbles: ['街坊们有最近要换身份证或者办居住证的没？', '有啥材料不清楚直接群里问我，免得白跑一趟'],
  },
  {
    id: 'marketing_xiaohongshu',
    residentIds: ['res_lin_xiaoyu'],
    category: '小红书种草',
    angle: '吐槽上周末按小红书高赞攻略去网红店打卡结果滤镜诈骗，顺便聊聊大家刷小红书踩过的雷',
    fallbackBubbles: ['救命，上周末按小红书万赞攻略去打卡，实景和照片简直是买家秀和卖家秀', '谁懂啊，以后探店还能信网图不？'],
  },
  {
    id: 'cinema_movie_chat',
    residentIds: ['res_lin_xiaoyu', 'res_wu_xiaobao'],
    category: '电影院线',
    angle: '聊起最近太平洋电影院热映的片子，问大家最近看过哪部好看的电影或者有没有准备去看的',
    fallbackBubbles: ['最近太平洋电影院上了好几部新片子呢', '群里有人最近去看电影了吗？哪部口碑最稳求安利'],
  },
  {
    id: 'grocery_fresh_deal',
    residentIds: ['res_zhao_jie'],
    category: '生鲜好物',
    angle: '晒一下永辉今天刚到的应季鲜果蔬菜品质特别好，顺带跟大家切磋十分钟快手菜',
    fallbackBubbles: ['今天永辉刚到的一批耙耙柑和豌豆尖嫩得掐得出水！', '下班不想大动干戈的时候，你们拿手十分钟快手菜都是啥？'],
  },
  {
    id: 'side_hustle_night',
    residentIds: ['res_wu_xiaobao'],
    category: '生活趣事',
    angle: '分享摆摊或影院兼职碰见的搞笑顾客，顺嘴调侃下自己打两份工的日常并好奇别人下班怎么玩',
    fallbackBubbles: ['刚在楼下碰见个狠人，点碗冰粉非要我把红糖换成无糖气泡水，给我整不会了', '你们下班除了躺平刷手机，有没有搞点啥副业或者整活爱好？'],
  },
  {
    id: 'teahouse_old_chengdu',
    residentIds: ['res_wang_laoban', 'res_liu_daye'],
    category: '老成都记忆',
    angle: '聊起以前成都老街的变化或者泡茶、下棋的讲究，问问群里年轻人还知道哪些老习俗',
    fallbackBubbles: ['刚才泡茶突然想起以前老玉林那会儿的光景咯', '你们现在年轻人，周末除了逛商场还喜欢克哪儿耍嘛？'],
  },
  {
    id: 'parenting_homework',
    residentIds: ['res_zhang_niangniang'],
    category: '带娃日常',
    angle: '吐槽外孙乐乐写小学口算作业磨磨蹭蹭，问问大家以前上学或者家里小孩写作业是不是都这样',
    fallbackBubbles: ['哎哟气得我脑壳疼，盯乐乐写一页口算比算公司总账还累', '你们小时候写作业是不是也要先喝水再上厕所拖半小时哟？'],
  },
  {
    id: 'rider_delivery_stories',
    residentIds: ['res_lu_fei'],
    category: '跑单趣事',
    angle: '分享跑闪购单的见闻或问街坊平时点外卖/买菜最在意送得快还是包装严实，顺口问大家今天要不要顺路捎点啥',
    fallbackBubbles: ['刚送完两单歇口气，玉林文创办公楼中午等电梯差点把我急冒烟', '问下大家平时点外卖，最看重送得快还是保温包装扎实呀？'],
  },

  // --- Wide Modern Internet & Daily Life (Broad Appeal) ---
  {
    id: 'internet_short_drama',
    ageGroups: ['young', 'middle', 'elderly'],
    category: '刷短剧',
    angle: '吐槽昨晚本来打算早睡结果被土味反转短剧硬控到半夜，聊聊大家有没有刷短剧上头的经历',
    fallbackBubbles: ['不是，那种两分钟一集的霸总反转短剧到底施了什么魔法', '昨晚本来准备十一点睡，结果被硬控到凌晨一点半，纯纯精神电子榨菜'],
  },
  {
    id: 'internet_zhihu',
    ageGroups: ['young', 'middle'],
    category: '知乎阅读',
    angle: '感慨以前查啥都要去知乎翻万字长文，现在注意力全被短视频拿捏了，聊聊大家还看不看长图文',
    fallbackBubbles: ['刚翻收藏夹才发现，我好像半年没正经打开过知乎看长文了', '现在看个三百字攻略都要嫌长，大家注意力是不是也被短视频惯坏了？'],
  },
  {
    id: 'internet_xiaohongshu_life',
    ageGroups: ['young', 'middle'],
    category: '小红书问答',
    angle: '吐槽现在遇事不决先搜小红书的习惯（去油渍、选家电、旅游避坑全靠网友野生攻略）',
    fallbackBubbles: ['刚衬衫滴了滴红油，第一反应居然不是问我妈而是打开小红书搜去渍大法', '你们现在遇到生活难题是不是也全指望网友野生攻略？'],
  },
  {
    id: 'daily_sleep_stayup',
    ageGroups: ['young', 'middle'],
    category: '熬夜睡眠',
    angle: '聊起昨晚又莫名其妙刷手机熬夜了，问群里大家平时都几点睡、有没有治失眠的偏方',
    fallbackBubbles: ['有没有人跟我一样，明明困得睁不开眼还非要再刷十分钟手机', '大家平时一般都几点能真正睡着呀？'],
  },
  {
    id: 'daily_checkup',
    ageGroups: ['young', 'middle', 'elderly'],
    category: '年度体检',
    angle: '聊起年度体检报告，问大家今年体检了没，有没有看着报告上一堆箭头心里发怵',
    fallbackBubbles: ['大家今年都去做体检了没？', '每次点开体检报告之前都跟开盲盒一样紧张哈哈'],
  },
  {
    id: 'daily_stray_cat',
    ageGroups: ['young', 'middle', 'elderly'],
    category: '小区萌宠',
    angle: '聊起玉林广场花坛边那只圆滚滚的流浪橘猫，问大家最近看见它没或者家里有没有养猫狗',
    fallbackBubbles: ['刚才路过广场花坛，看见那只大橘猫又晒着太阳睡得四仰八叉', '群里有人家里养猫或者养狗吗？'],
  },
  {
    id: 'daily_parcel_locker',
    ageGroups: ['young', 'middle', 'elderly'],
    category: '快递网购',
    angle: '吐槽自己拆了一堆快递泡沫纸比东西还多，顺便晒或打听几十块就能买到的大满足小物件',
    fallbackBubbles: ['刚去快递柜一口气抱了三个大箱子回来，拆完发现一半都是空气泡泡纸', '有没有几十块钱买到但用着贼爽的小玩意儿？求种草一个'],
  },
  {
    id: 'daily_weekend_trip',
    ageGroups: ['young', 'middle', 'elderly'],
    category: '周末出游',
    angle: '问群里大家周末如果天气好，成都周边有没有不堵车又适合放空晒太阳的地方推荐',
    fallbackBubbles: ['提前打听下，成都周边有没有人少景好、周末适合去晒太阳发呆的地方？', '不想去那种人挤人的网红古镇了'],
  },
  {
    id: 'daily_takeout_coupon',
    ageGroups: ['young', 'middle'],
    category: '拼单省钱',
    angle: '聊起现在点外卖凑满减和拼团，吐槽算法比奥数题还难算',
    fallbackBubbles: ['现在点个外卖算满减券简直跟做高数题一样费脑子', '你们平时是自己做饭多还是点外卖多呀？'],
  },
  {
    id: 'daily_phone_battery',
    ageGroups: ['young', 'middle', 'elderly'],
    category: '手机数码',
    angle: '聊起手机电量焦虑或内存动不动爆满，问大家一台手机一般用几年换',
    fallbackBubbles: ['我的手机电量现在一天得充两回，内存也老提示不足', '大家一台手机一般都用几年才换呀？'],
  },
  {
    id: 'hotpot_evening_invite',
    ageGroups: ['young', 'middle', 'elderly'],
    hours: [17, 24],
    category: '火锅聚会',
    angle: '闻到玉林老火锅飘出来的牛油香味，顺口问群里有没有人晚上看完电影一起去二楼包间或者一楼九宫格涮一顿',
    fallbackBubbles: ['刚路过玉林老火锅，牛油香味飘满整条玉林街！', '今晚有没有空的朋友，要不约一桌去涮毛肚黄喉？'],
  },
  {
    id: 'hotpot_midnight_snack',
    ageGroups: ['young', 'middle'],
    hours: [21, 2],
    category: '深夜烟火',
    angle: '夜深了还没睡，聊起晚上还在营业的玉林老火锅、玉林西路小酒馆或者冰粉摊，问群里还有哪些夜猫子没睡',
    fallbackBubbles: ['这个点群里还有夜猫子醒着没？', '玉林老火锅楼上灯还亮着呢，闻着味道肚子又叫了哈哈'],
  },
  {
    id: 'tavern_folk_night',
    residentIds: ['res_shen_wei', 'res_lao_tan', 'res_tang_tang'],
    hours: [17, 24],
    category: '玉林文艺夜生活',
    angle: '聊聊玉林四巷长野书局新淘的黑胶唱片、爱转角新到的鲜花豆子，或者玉林西路小酒馆今晚的民谣弹唱',
    fallbackBubbles: ['今晚玉林西路风特别凉快，小酒馆刚调好音', '下班路过玉林四巷或者玉林西路的朋友，有空进来坐会儿听两首歌呀'],
  },
  {
    id: 'market_fresh_deli',
    residentIds: ['res_chen_erjie', 'res_liao_laoban', 'res_wu_popo'],
    hours: [6, 19],
    category: '菜市烟火',
    angle: '聊起玉林综合市场今天刚出锅的卤菜、鲜毛肚和当季嫩菜，跟街坊互通早晚市行情',
    fallbackBubbles: ['玉林综合市场刚出锅一批卤猪耳和甜皮鸭，香得一条巷子都闻得到！', '今天菜市里的豌豆尖和鲜笋嫩得很，要买趁早哟'],
  },
];

function isHourInWindow(hour: number, [start, end]: [number, number]): boolean {
  if (start <= end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

/** Pick a fresh, persona- and time-appropriate wide topic seed while avoiding recent repeats. */
export function pickProactiveTopicSeed(
  resident: ResidentProfile,
  hour: number,
  recentSeedIds: string[],
): ProactiveTopicSeed {
  const recentSet = new Set(recentSeedIds);
  const matching = PROACTIVE_TOPIC_SEEDS.filter((seed) => {
    if (seed.residentIds && !seed.residentIds.includes(resident.id)) return false;
    if (!seed.residentIds && seed.ageGroups && !seed.ageGroups.includes(resident.ageGroup)) {
      return false;
    }
    if (seed.hours && !isHourInWindow(hour, seed.hours)) return false;
    return true;
  });

  const pool = matching.length > 0 ? matching : PROACTIVE_TOPIC_SEEDS.filter((s) => !s.residentIds);
  const fresh = pool.filter((s) => !recentSet.has(s.id));
  const candidates = fresh.length > 0 ? fresh : pool;

  // Give occupation-specific seeds a slight natural boost while still mixing broadly with modern life topics
  const weighted: ProactiveTopicSeed[] = [];
  for (const s of candidates) {
    weighted.push(s);
    if (s.residentIds?.includes(resident.id)) {
      weighted.push(s);
    }
  }
  return weighted[Math.floor(Math.random() * weighted.length)] ?? PROACTIVE_TOPIC_SEEDS[0];
}
