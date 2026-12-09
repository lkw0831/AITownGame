import type { BodyCondition, DeliveryItemId, MoodKind, StreetFeedCategory } from '@aitown/shared';
import type { TownDatabase } from './db.js';
import type { ResidentMemoryStore } from './residentMemory.js';

export interface DirectorFeedPost {
  category: StreetFeedCategory;
  authorId: string;
  authorName: string;
  content: string;
  landmarkId: string | null;
  residentIds: string[];
  /** Optional 0-token private venting line for custom groups containing the main resident. */
  privateVent?: {
    residentId: string;
    residentName: string;
    content: string;
  };
}

export interface PersonalLifeEventDef {
  id: string;
  residentId: string;
  mood: MoodKind;
  bodyCondition: BodyCondition;
  /** Real-world duration this mood/obsession lingers unless resolved earlier by a player. */
  durationMinutesReal: number;
  /** Virtual minutes the resident overrides their normal schedule. */
  overrideVirtualMinutes: number;
  overrideLandmarkId: string;
  overrideActivity: string;
  obsession: string;
  memorySummary: string;
  gossipHook: string;
  importance: number;
}

interface ArcParticipantBeat {
  residentId: string;
  mood: MoodKind;
  bodyCondition?: BodyCondition;
  overrideLandmarkId: string;
  overrideActivity: string;
  obsession: string;
  memorySummary: string;
  /** Short secondhand street rumor others can spread after hearing about it. */
  gossipHook?: string;
}

interface MiniArcStageDef {
  stageIndex: number;
  summary: string;
  /** Virtual minutes before automatically advancing to next stage (ignored on final stage). */
  virtualDurationMinutes: number;
  beats: ArcParticipantBeat[];
}

export interface MiniArcDef {
  id: string;
  title: string;
  participantIds: string[];
  stages: MiniArcStageDef[];
}

export interface LifeDirectorPersistedState {
  lastScheduledDay: number;
  dailyPersonalCount: number;
  nextPersonalEventAtMs: number;
  nextNpcDeliveryAtMs: number;
  recentEventIds: string[];
  recentArcIds: string[];
  activeArc: {
    arcId: string;
    stageIndex: number;
    nextAdvanceAtMs: number;
  } | null;
}

export interface DirectorAction {
  residentId: string;
  overrideLandmarkId: string;
  overrideActivity: string;
  feedPost?: DirectorFeedPost;
  npcDeliveryOrder?: {
    residentId: string;
    itemId: DeliveryItemId;
    note: string;
  };
}

/** 16 authentic Chengdu daily life twists across all 11 residents (0 Token trigger). */
const PERSONAL_LIFE_EVENTS: PersonalLifeEventDef[] = [
  {
    id: 'evt_chen_boss_scold',
    residentId: 'res_chen_hao',
    mood: 'angry',
    bodyCondition: 'tired',
    durationMinutesReal: 180,
    overrideVirtualMinutes: 240,
    overrideLandmarkId: 'lm_teahouse_mj1',
    overrideActivity: '请假翘班在茶馆发呆',
    obsession: '上午被老板在工作群里连怼需求改五版，一怒请了年假溜来老王茶馆躲清静',
    memorySummary: '上午被老板在群里怼得火大，直接请半天年假溜出数码大厦到茶馆摆烂',
    gossipHook: '听说程序员小陈上午被老板怼惨了，直接请假躲到老王茶馆发呆',
    importance: 8,
  },
  {
    id: 'evt_chen_ai_crash',
    residentId: 'res_chen_hao',
    mood: 'exhausted',
    bodyCondition: 'tired',
    durationMinutesReal: 150,
    overrideVirtualMinutes: 180,
    overrideLandmarkId: 'lm_bingfen_stall',
    overrideActivity: '学AI框架学吐血透口气',
    obsession: '通宵折腾新 AI Agent 框架报错到吐血，脑袋嗡嗡响出来透口气吃碗甜的',
    memorySummary: '学新AI框架折腾一宿全是报错差点学吐血，下楼吹风压压惊',
    gossipHook: '程序员小陈熬夜学啥子AI学得眼圈黢黑，看着快累吐血咯',
    importance: 8,
  },
  {
    id: 'evt_liu_sprain_ankle',
    residentId: 'res_liu_daye',
    mood: 'annoyed',
    bodyCondition: 'limping',
    durationMinutesReal: 200,
    overrideVirtualMinutes: 180,
    overrideLandmarkId: 'lm_hospital_clinic',
    overrideActivity: '崴脚一瘸一拐找李大夫',
    obsession: '早上在3号院下楼梯踩滑把右脚崴了，嘴硬说没事但走起来一瘸一拐只好来找李大夫',
    memorySummary: '早上在3号院楼梯踩滑摔了一跤把脚崴了，一瘸一拐去社区医院找李大夫看脚',
    gossipHook: '刘大爷早上在3号院下楼摔一跤把脚崴咯，嘴硬得很还是瘸着去找李大夫了',
    importance: 8,
  },
  {
    id: 'evt_liu_veggie_quarrel',
    residentId: 'res_liu_daye',
    mood: 'angry',
    bodyCondition: 'healthy',
    durationMinutesReal: 160,
    overrideVirtualMinutes: 160,
    overrideLandmarkId: 'lm_teahouse_mj1',
    overrideActivity: '在茶馆气呼呼吐槽买菜贵',
    obsession: '刚才买菜发现摊主涨价还少给二两称，当场吵了一架气得胡子直翘',
    memorySummary: '买菜买贵了还怀疑摊主少称，跟对方大吵一架回茶馆越想越气',
    gossipHook: '刘大爷刚才买菜觉得买贵了跟摊主干了一架，气呼呼跑去茶馆摆龙门阵',
    importance: 8,
  },
  {
    id: 'evt_zhang_cut_finger',
    residentId: 'res_zhang_niangniang',
    mood: 'annoyed',
    bodyCondition: 'cut_finger',
    durationMinutesReal: 180,
    overrideVirtualMinutes: 150,
    overrideLandmarkId: 'lm_hospital_clinic',
    overrideActivity: '切到手来医院包扎',
    obsession: '在家切土豆丝走神把左手食指划了个口子，赶紧跑来医院让李大夫上药包扎',
    memorySummary: '在家切菜走神把左手食指划破流血了，来社区医院找李大夫涂碘伏贴纱布',
    gossipHook: '张嬢嬢在家切土豆丝不小心把手指切着咯，刚去医院找李大夫包扎了',
    importance: 8,
  },
  {
    id: 'evt_zhang_dil_quarrel',
    residentId: 'res_zhang_niangniang',
    mood: 'upset',
    bodyCondition: 'healthy',
    durationMinutesReal: 200,
    overrideVirtualMinutes: 180,
    overrideLandmarkId: 'lm_plaza_center',
    overrideActivity: '广场独自坐着生闷气',
    obsession: '刚才电话里跟儿媳为乐乐写作业和吃饭咸淡拌了两句嘴，心里又委屈又堵得慌',
    memorySummary: '跟儿媳为带乐乐的事拌了两句嘴，心里委屈得不行出来广场吹风顺气',
    gossipHook: '张嬢嬢刚跟儿媳拌了两句嘴，一个人躲在玉林广场叹气呢',
    importance: 9,
  },
  {
    id: 'evt_sun_customer_complaint',
    residentId: 'res_sun_ting',
    mood: 'upset',
    bodyCondition: 'healthy',
    durationMinutesReal: 180,
    overrideVirtualMinutes: 150,
    overrideLandmarkId: 'lm_plaza_center',
    overrideActivity: '躲在广场长椅缓情绪',
    obsession: '在柜台遇到个听不进解释的大爷非说银行吞了他利息，劈头盖脸骂了十分钟差点委屈哭',
    memorySummary: '在农商行柜台被糊涂客户无理指责吞利息，受了一肚子委屈溜出来吹吹风',
    gossipHook: '农商行的小孙柜员上午在窗口被人无理骂了一顿，委屈得跑广场散心去了',
    importance: 8,
  },
  {
    id: 'evt_lin_proposal_rejected',
    residentId: 'res_lin_xiaoyu',
    mood: 'upset',
    bodyCondition: 'tired',
    durationMinutesReal: 180,
    overrideVirtualMinutes: 180,
    overrideLandmarkId: 'lm_mall_2f_cinema',
    overrideActivity: '方案被毙溜来看电影散心',
    obsession: '熬三个大夜写的品牌策划被甲方一句话全盘毙掉，委屈得干脆请半天假去电影院放空',
    memorySummary: '熬夜三天的品牌方案被甲方一稿毙掉，心情跌到谷底请假去太平洋电影院躲清静',
    gossipHook: '数码大厦的晓雨熬夜做的方案被甲方毙了，气得直接请假去看电影散心',
    importance: 8,
  },
  {
    id: 'evt_zhao_bad_produce',
    residentId: 'res_zhao_jie',
    mood: 'angry',
    bodyCondition: 'healthy',
    durationMinutesReal: 150,
    overrideVirtualMinutes: 150,
    overrideLandmarkId: 'lm_mall_1f_supermarket',
    overrideActivity: '跟供货商拍桌子退次品菜',
    obsession: '早市供货商掺了一箱蔫巴叶子菜想蒙混过关，气得我当场拍桌子勒令全退',
    memorySummary: '早市查验发现供货商发次品菜，当场拍桌子把对方骂了一顿全数退货',
    gossipHook: '永辉的赵姐早上发现供货商掺次品菜，霸气拍桌子把人训惨了',
    importance: 8,
  },
  {
    id: 'evt_xiaobao_dead_battery',
    residentId: 'res_wu_xiaobao',
    mood: 'exhausted',
    bodyCondition: 'tired',
    durationMinutesReal: 140,
    overrideVirtualMinutes: 150,
    overrideLandmarkId: 'lm_bingfen_stall',
    overrideActivity: '三轮车没电推回来喘粗气',
    obsession: '进冰粉料回来三轮车半路彻底没电，顶着大太阳硬生生推了两公里胳膊快断了',
    memorySummary: '冰粉三轮车半路亏电罢工，硬推两公里回玉林广场累得直喘粗气',
    gossipHook: '冰粉小宝的三轮车半路没电咯，大热天硬推两公里回来快累虚脱了',
    importance: 8,
  },
  {
    id: 'evt_chen_hotpot_decompress',
    residentId: 'res_chen_hao',
    mood: 'happy',
    bodyCondition: 'healthy',
    durationMinutesReal: 90,
    overrideVirtualMinutes: 30,
    overrideLandmarkId: 'lm_hotpot_1f_hall',
    overrideActivity: '去小明重庆老火锅涮毛肚犒劳自己',
    obsession: '连调三天的线上慢查询终于定位并优化掉了，奖励自己去小明重庆老火锅狠狠涮一顿九宫格毛肚鸭肠',
    memorySummary: '搞定线上棘手慢查询 Bug，开心得直奔小明重庆老火锅一楼大堂涮毛肚庆祝',
    gossipHook: '数码大厦的程序员小陈刚把大 Bug 修好，乐呵呵跑去小明重庆老火锅涮毛肚庆祝了',
    importance: 7,
  },
  {
    id: 'evt_wang_hotpot_vip_treat',
    residentId: 'res_wang_laoban',
    mood: 'happy',
    bodyCondition: 'healthy',
    durationMinutesReal: 90,
    overrideVirtualMinutes: 35,
    overrideLandmarkId: 'lm_hotpot_2f_vip',
    overrideActivity: '小明重庆老火锅2楼包间摆龙门阵',
    obsession: '新进的一批蒙顶甘露大获好评，心情好得很，跑去小明重庆老火锅二楼观景包间占个大圆桌喊老街坊一起涮肉喝两杯',
    memorySummary: '茶馆新茶大卖心情舒畅，去小明重庆老火锅二楼豪华包间点了一桌红锅犒劳自己和老街坊',
    gossipHook: '老王茶馆的王老板今天心情好得很，跑去小明重庆老火锅二楼豪华包间张罗吃火锅去了',
    importance: 7,
  },
  {
    id: 'evt_wang_boiler_broken',
    residentId: 'res_wang_laoban',
    mood: 'annoyed',
    bodyCondition: 'healthy',
    durationMinutesReal: 140,
    overrideVirtualMinutes: 150,
    overrideLandmarkId: 'lm_teahouse_mj1',
    overrideActivity: '满头汗鼓捣罢工的烧水壶',
    obsession: '茶馆大烧水桶突然跳闸不烧水了，折腾一上午差点耽误老茶客喝早茶',
    memorySummary: '茶馆烧水桶早上突然跳闸罢工，手忙脚乱借电水壶顶着出了一头汗',
    gossipHook: '老王茶馆早上烧水壶罢工咯，王老板急得满院子借水壶',
    importance: 7,
  },
  {
    id: 'evt_li_stubborn_patient',
    residentId: 'res_li_daifu',
    mood: 'annoyed',
    bodyCondition: 'healthy',
    durationMinutesReal: 150,
    overrideVirtualMinutes: 150,
    overrideLandmarkId: 'lm_hospital_clinic',
    overrideActivity: '气呼呼收拾诊台念叨医嘱',
    obsession: '刚才来个年轻人血压偏高还天天喝冰美式熬到三点，劝了半天死活不听气死我了',
    memorySummary: '接诊个死活不听医嘱还熬夜喝冰水的年轻人，气得直吹胡子',
    gossipHook: '李大夫今天又在社区医院被不听话的年轻人气得吹胡子瞪眼',
    importance: 7,
  },
  {
    id: 'evt_zhou_leak_mediation',
    residentId: 'res_zhou_pianjing',
    mood: 'exhausted',
    bodyCondition: 'tired',
    durationMinutesReal: 150,
    overrideVirtualMinutes: 140,
    overrideLandmarkId: 'lm_teahouse_mj1',
    overrideActivity: '调解漏水纠纷后讨杯水润喉',
    obsession: '调解了一上午3号院楼上楼下卫生间漏水扯皮，好不容易签完字嗓子都喊哑了',
    memorySummary: '调解一上午邻里漏水纠纷总算握手言和，累得跑去老王茶馆讨杯热茶润喉',
    gossipHook: '周片警调解一上午漏水纠纷把嗓子都喊哑了，刚去茶馆歇气',
    importance: 7,
  },
  {
    id: 'evt_lele_torn_pants',
    residentId: 'res_lele',
    mood: 'upset',
    bodyCondition: 'healthy',
    durationMinutesReal: 160,
    overrideVirtualMinutes: 160,
    overrideLandmarkId: 'lm_plaza_center',
    overrideActivity: '捂着破裤腿躲在广场不敢回家',
    obsession: '刚才在广场追流浪橘猫摔了一跤，把新裤子膝盖蹭破个大洞，不敢回家怕外婆打屁股',
    memorySummary: '追广场流浪橘猫摔跤把裤子磨破个洞，心虚得很躲在花坛边不敢回3号院',
    gossipHook: '张嬢嬢家外孙乐乐追猫把裤腿摔破咯，正躲在广场不敢回家呢',
    importance: 8,
  },
  {
    id: 'evt_zhang_cheap_eggs',
    residentId: 'res_zhang_niangniang',
    mood: 'happy',
    bodyCondition: 'healthy',
    durationMinutesReal: 140,
    overrideVirtualMinutes: 140,
    overrideLandmarkId: 'lm_teahouse_mj1',
    overrideActivity: '拎着特价土鸡蛋乐呵呵炫耀',
    obsession: '早起在永辉抢到最后两板打折土鸡蛋，便宜了快十块钱，走路都带风',
    memorySummary: '在永辉早市抢到超划算的土鸡蛋，心情巴适得很去茶馆逢人就夸',
    gossipHook: '张嬢嬢早起抢到特价土鸡蛋开心坏了，在茶馆逢人就炫耀',
    importance: 7,
  },
  {
    id: 'evt_xiaobao_sold_out',
    residentId: 'res_wu_xiaobao',
    mood: 'happy',
    bodyCondition: 'healthy',
    durationMinutesReal: 140,
    overrideVirtualMinutes: 140,
    overrideLandmarkId: 'lm_plaza_center',
    overrideActivity: '冰粉提前卖光乐呵呵溜达',
    obsession: '今天手搓冰粉生意爆好提前两小时卖空，净赚比平时多一倍，开心得想请街坊喝茶',
    memorySummary: '今天手搓冰粉大卖提前售罄，乐呵呵地在广场溜达数利润',
    gossipHook: '冰粉小宝今天生意火爆提前卖光咯，乐得合不拢嘴',
    importance: 7,
  },
  {
    id: 'evt_lufei_low_battery',
    residentId: 'res_lu_fei',
    mood: 'annoyed',
    bodyCondition: 'tired',
    durationMinutesReal: 90,
    overrideVirtualMinutes: 90,
    overrideLandmarkId: 'lm_apt3_2f_home',
    overrideActivity: '回3号院给电瓶车急充补电',
    obsession: '昨晚忘了插牢电瓶车充电器，跑完两趟午高峰电量直闪红灯，赶紧先插上充会儿电',
    memorySummary: '电瓶车忘了插稳充电器，午高峰电量见底差点推车回来',
    gossipHook: '骑手阿飞电瓶车跑得闪红灯了，刚风风火火回3号院补电去咯',
    importance: 6,
  },
  {
    id: 'evt_lufei_five_star_tip',
    residentId: 'res_lu_fei',
    mood: 'happy',
    bodyCondition: 'healthy',
    durationMinutesReal: 100,
    overrideVirtualMinutes: 90,
    overrideLandmarkId: 'lm_plaza_center',
    overrideActivity: '在玉林广场美滋滋刷五星好评',
    obsession: '刚帮3号院大爷扛大米上楼，收到个大红字五星好评加一瓶冰矿泉水，干劲拉满',
    memorySummary: '顺手帮街坊扛米上楼收获五星好评和冰水，跑单劲头十足',
    gossipHook: '骑手阿飞刚顺手帮街坊扛东西上楼拿了个大五星好评，在广场乐得合不拢嘴',
    importance: 6,
  },
];

/** 4 authentic 3-stage multi-character Chengdu community mini-arcs (0 Token orchestration). */
const COMMUNITY_MINI_ARCS: MiniArcDef[] = [
  {
    id: 'arc_liu_scam',
    title: '刘大爷反诈惊魂',
    participantIds: ['res_liu_daye', 'res_sun_ting', 'res_zhou_pianjing'],
    stages: [
      {
        stageIndex: 0,
        summary: '刘大爷收到“内部高息养老理财”短信动了心，悄悄往成都农商银行走准备转三万块',
        virtualDurationMinutes: 85,
        beats: [
          {
            residentId: 'res_liu_daye',
            mood: 'happy',
            overrideLandmarkId: 'lm_bank_counter',
            overrideActivity: '兴冲冲去农商行办“高息理财”',
            obsession: '手机收到条“国企老职工专享18%高息养老理财”短信，偷偷来农商行准备把三万定期转过去发笔财',
            memorySummary: '收到高息养老理财短信动心了，悄悄去成都农商银行准备转三万块',
          },
        ],
      },
      {
        stageIndex: 1,
        summary: '在农商行柜台被小孙柜员一眼看出电诈拦下，刘大爷要面子不服气拌嘴，周片警赶来反诈劝阻',
        virtualDurationMinutes: 85,
        beats: [
          {
            residentId: 'res_liu_daye',
            mood: 'angry',
            overrideLandmarkId: 'lm_bank_counter',
            overrideActivity: '在银行柜台跟小孙争执转账',
            obsession: '我想转三万买高息理财，小孙柜员死活拦着说这是电信诈骗还把周片警喊来了，我哪有那么好骗嘛！',
            memorySummary: '在农商行转账被小孙柜员怀疑遭遇电信诈骗拦下，还叫来周片警，面子上挂不住',
            gossipHook: '农商行出大事咯！刘大爷差点被高息理财短信骗走三万块，小孙柜员硬给拦下来了',
          },
          {
            residentId: 'res_sun_ting',
            mood: 'annoyed',
            overrideLandmarkId: 'lm_bank_counter',
            overrideActivity: '紧盯柜台死命拦住刘大爷转账',
            obsession: '刘大爷非要给陌生私人账户转三万买“18%养老理财”，明显是电信诈骗！我拦着不给转他还急眼了，赶紧喊了周片警过来',
            memorySummary: '在农商行柜台识破刘大爷差点中电信诈骗，拦住三万转账并紧急叫来周片警',
            gossipHook: '小孙柜员太机灵咯，刚才在窗口死活拦住刘大爷没让骗子转走三万块',
          },
          {
            residentId: 'res_zhou_pianjing',
            mood: 'annoyed',
            overrideLandmarkId: 'lm_bank_counter',
            overrideActivity: '赶到农商行现场反诈劝阻',
            obsession: '接到农商行小孙反诈预警，刘大爷差点给骗子转三万，正苦口婆心给他看同类诈骗案例劝阻',
            memorySummary: '接到小孙预警赶赴农商行，现场对差点被高息理财诈骗的刘大爷做反诈劝阻',
          },
        ],
      },
      {
        stageIndex: 2,
        summary: '骗局彻底拆穿保住养老钱，刘大爷嘴硬死不认账灰溜溜回茶馆，小孙和周片警松了口气',
        virtualDurationMinutes: 140,
        beats: [
          {
            residentId: 'res_liu_daye',
            mood: 'upset',
            overrideLandmarkId: 'lm_teahouse_mj1',
            overrideActivity: '在茶馆嘴硬装淡定压惊',
            obsession: '刚刚周片警把那个高息理财骗局彻底拆穿了，三万块总算保住，但实在太丢面子了，谁问我我都说我早就晓得是骗子逗他们耍的！',
            memorySummary: '差点被电信诈骗三万块幸好小孙和周片警拦住，保住养老钱但丢尽面子在茶馆死撑',
            gossipHook: '刘大爷差点被电诈三万块被周片警救回来咯，现在躲在茶馆嘴硬说自己早就晓得',
          },
          {
            residentId: 'res_sun_ting',
            mood: 'happy',
            overrideLandmarkId: 'lm_bank_counter',
            overrideActivity: '保住大爷养老钱长舒一口气',
            obsession: '总算和周片警一起把刘大爷的三万养老钱保住了！虽然刚才被大爷吼了几句，但心里特别有成就感',
            memorySummary: '和周片警联手保住了刘大爷三万养老钱，心里踏实又开心',
          },
          {
            residentId: 'res_zhou_pianjing',
            mood: 'happy',
            overrideLandmarkId: 'lm_bulletin_board',
            overrideActivity: '去公示栏贴最新反诈提醒',
            obsession: '刚帮刘大爷止损三万电诈资金，趁热来公示栏贴张防高息养老骗局提醒，顺便嘱咐街坊守好钱袋子',
            memorySummary: '成功劝阻刘大爷电诈转账三万元，顺路去社区通报栏加强反诈宣传',
          },
        ],
      },
    ],
  },
  {
    id: 'arc_lele_exam',
    title: '乐乐藏62分考卷',
    participantIds: ['res_lele', 'res_zhang_niangniang', 'res_wang_laoban'],
    stages: [
      {
        stageIndex: 0,
        summary: '乐乐数学口算考了62分，把卷子塞进鞋柜底下后偷偷溜去冰粉摊躲着',
        virtualDurationMinutes: 80,
        beats: [
          {
            residentId: 'res_lele',
            mood: 'upset',
            overrideLandmarkId: 'lm_bingfen_stall',
            overrideActivity: '心虚躲在冰粉摊边不敢回家',
            obsession: '今天数学口算只考了62分，我把卷子折起来塞在3号院鞋柜底下了，不敢回家怕外婆张嬢嬢发现！',
            memorySummary: '数学口算考了62分，偷偷把卷子藏在鞋柜底下溜到冰粉摊躲风头',
          },
        ],
      },
      {
        stageIndex: 1,
        summary: '张嬢嬢扫地翻出62分卷子气冲冲满街找外孙，顺路在茶馆跟王老板吐槽',
        virtualDurationMinutes: 80,
        beats: [
          {
            residentId: 'res_zhang_niangniang',
            mood: 'angry',
            overrideLandmarkId: 'lm_teahouse_mj1',
            overrideActivity: '拿着62分卷子满街找乐乐',
            obsession: '扫地从鞋柜底下扫出乐乐藏的62分数学卷子！这小皮猴还给我溜不见咯，气得我拿着卷子满街抓人',
            memorySummary: '在鞋柜底下翻出乐乐藏的62分考卷，气呼呼满街找外孙顺路在茶馆打听',
            gossipHook: '乐乐数学考62分藏鞋柜底下被张嬢嬢扫出来了，张嬢嬢正满街抓外孙呢',
          },
          {
            residentId: 'res_wang_laoban',
            mood: 'happy',
            overrideLandmarkId: 'lm_teahouse_mj1',
            overrideActivity: '笑呵呵帮张嬢嬢打圆场劝消气',
            obsession: '张嬢嬢举着乐乐62分卷子气冲冲来茶馆找人，我赶紧倒杯花茶帮娃娃说两句好话劝她莫动气',
            memorySummary: '张嬢嬢拿着乐乐62分卷子来茶馆找人，我忙着劝她消消气别吓着娃',
            gossipHook: '听说张嬢嬢刚从鞋柜翻出乐乐62分考卷，气得满幸福巷找娃呢',
          },
        ],
      },
      {
        stageIndex: 2,
        summary: '张嬢嬢在冰粉摊抓到乐乐，刀子嘴豆腐心数落两句还是买碗冰粉哄着回去改错题',
        virtualDurationMinutes: 130,
        beats: [
          {
            residentId: 'res_zhang_niangniang',
            mood: 'calm',
            overrideLandmarkId: 'lm_bingfen_stall',
            overrideActivity: '数落完乐乐给买碗冰粉哄着改错',
            obsession: '在冰粉摊把乐乐抓现行了，看他眼泪汪汪怪可怜的，数落两句还是买了碗红糖冰粉哄着回去把错题改了',
            memorySummary: '在冰粉摊找到躲起来的乐乐，心软买碗冰粉哄着外孙回家改数学错题',
          },
          {
            residentId: 'res_lele',
            mood: 'happy',
            overrideLandmarkId: 'lm_bingfen_stall',
            overrideActivity: '吸溜冰粉答应外婆回去改错题',
            obsession: '外婆找到我虽然凶了两句，但没有打屁股还给我买了冰粉！我发誓下次口算一定要考九十分！',
            memorySummary: '藏卷子被外婆抓到了，但外婆心软给我买了冰粉，答应乖乖改错题',
          },
        ],
      },
    ],
  },
  {
    id: 'arc_chen_burnout',
    title: '小陈请假出逃记',
    participantIds: ['res_chen_hao', 'res_wang_laoban', 'res_li_daifu'],
    stages: [
      {
        stageIndex: 0,
        summary: '程序员小陈学AI框架报错到吐血又被老板怼，干脆请假溜去老王茶馆瘫着',
        virtualDurationMinutes: 85,
        beats: [
          {
            residentId: 'res_chen_hao',
            mood: 'exhausted',
            bodyCondition: 'tired',
            overrideLandmarkId: 'lm_teahouse_mj1',
            overrideActivity: '请假溜来茶馆瘫着放空',
            obsession: '学新AI框架报错一宿没睡，早上又被老板在群里怼需求，心态彻底崩了请半天假来老王茶馆瘫着',
            memorySummary: '学AI报错加被老板怼心态崩了，干脆请假溜来老王茶馆摆烂',
            gossipHook: '程序员小陈今天心态崩了请假不去数码大厦，大白天瘫在老王茶馆发呆呢',
          },
        ],
      },
      {
        stageIndex: 1,
        summary: '王老板泡热茶开导小陈，正好撞上李大夫来喝茶一眼看穿熬夜黑眼圈一顿毒舌训斥',
        virtualDurationMinutes: 85,
        beats: [
          {
            residentId: 'res_wang_laoban',
            mood: 'calm',
            overrideLandmarkId: 'lm_teahouse_mj1',
            overrideActivity: '给翘班的小陈续热茶开导',
            obsession: '小陈今天被老板怼惨了请假来我这儿发呆，我给他泡了杯热竹叶青宽宽心，打工嘛莫把身体熬垮咯',
            memorySummary: '小陈请假躲来茶馆叹气，我泡茶宽慰他顺便聊点老成都慢生活',
          },
          {
            residentId: 'res_li_daifu',
            mood: 'annoyed',
            overrideLandmarkId: 'lm_teahouse_mj1',
            overrideActivity: '在茶馆指着小陈黑眼圈训话',
            obsession: '来茶馆喝口茶正好撞见小陈眼圈黑得像熊猫还喊头晕！明摆着通宵写代码熬的，狠狠训了他两句让他早点睡',
            memorySummary: '在茶馆撞见请假的小陈熬得脸色发青，狠狠念叨了一顿叮嘱他今晚十一点前睡',
            gossipHook: '小陈在茶馆被李大夫抓着黑眼圈训了十分钟，头都不敢抬',
          },
          {
            residentId: 'res_chen_hao',
            mood: 'upset',
            bodyCondition: 'tired',
            overrideLandmarkId: 'lm_teahouse_mj1',
            overrideActivity: '缩在茶馆听李大夫念叨养生',
            obsession: '来茶馆躲老板结果撞上李大夫，被他一眼看穿熬通宵训了十分钟，不过喝着王老板的热茶心里倒暖和了点',
            memorySummary: '在茶馆被王老板宽慰又被李大夫训了一顿熬夜，心里郁闷散了不少',
          },
        ],
      },
      {
        stageIndex: 2,
        summary: '小陈被街坊暖心劝住缓过神来，去广场散步透透气准备明天好好跟老板沟通',
        virtualDurationMinutes: 120,
        beats: [
          {
            residentId: 'res_chen_hao',
            mood: 'calm',
            bodyCondition: 'healthy',
            overrideLandmarkId: 'lm_plaza_center',
            overrideActivity: '广场吹风缓过神来',
            obsession: '喝完王老板的茶又听李大夫念完，气消了一大半，在广场走两圈准备明天心平气和找老板把排期谈清楚',
            memorySummary: '在老王茶馆被街坊开导后缓过劲了，决定不再内耗明天好好谈需求排期',
          },
        ],
      },
    ],
  },
  {
    id: 'arc_zhang_bargain',
    title: '永辉排骨风波',
    participantIds: ['res_zhang_niangniang', 'res_zhao_jie', 'res_zhou_pianjing'],
    stages: [
      {
        stageIndex: 0,
        summary: '张嬢嬢在永辉买排骨觉得算贵了跟理货员吵起来，赵姐赶紧出来复秤查价签',
        virtualDurationMinutes: 80,
        beats: [
          {
            residentId: 'res_zhang_niangniang',
            mood: 'angry',
            overrideLandmarkId: 'lm_mall_1f_supermarket',
            overrideActivity: '在永辉生鲜区为排骨价钱理论',
            obsession: '刚称了两斤排骨发现比标价贵了八块钱，我当会计几十年还能算错账？正拉着赵姐核对价签呢',
            memorySummary: '在永辉买排骨觉得多收了八块钱，当场拉着理货员和赵姐核对价签',
            gossipHook: '张嬢嬢刚才在永辉超市为两斤排骨的价钱跟人理论起来咯',
          },
          {
            residentId: 'res_zhao_jie',
            mood: 'annoyed',
            overrideLandmarkId: 'lm_mall_1f_supermarket',
            overrideActivity: '满头汗帮张嬢嬢复秤核对价签',
            obsession: '张嬢嬢把黑猪肋排和普通排骨价签看串行了，急得嗓门贼大，我赶紧复秤拿价签牌耐心给她对账',
            memorySummary: '张嬢嬢买排骨看串价签急眼了，我赶紧拿复秤和价签耐心核对解释',
          },
        ],
      },
      {
        stageIndex: 1,
        summary: '误会解开原来是看串价签，赵姐大方送把嫩豌豆尖顺气，张嬢嬢不好意思回茶馆猛夸赵姐',
        virtualDurationMinutes: 120,
        beats: [
          {
            residentId: 'res_zhang_niangniang',
            mood: 'happy',
            overrideLandmarkId: 'lm_teahouse_mj1',
            overrideActivity: '拎着赵姐送的豌豆尖夸人家厚道',
            obsession: '刚才在永辉闹了乌龙是我把黑猪排骨价签看串了，赵姐不仅没甩脸色还顺手送了我一把嫩豌豆尖，真会做人！',
            memorySummary: '排骨价钱误会解开了，赵姐大方送了把嫩豌豆尖，心里过意不去逢人夸赵姐厚道',
            gossipHook: '张嬢嬢在永辉买排骨闹乌龙看串价签，赵姐送把豌豆尖哄得她乐呵呵直夸厚道',
          },
          {
            residentId: 'res_zhao_jie',
            mood: 'happy',
            overrideLandmarkId: 'lm_mall_1f_supermarket',
            overrideActivity: '化解误会心情舒畅理货',
            obsession: '给张嬢嬢对清账还送了把刚到货的豌豆尖，老人家当场笑开花，做街坊生意讲究的就是个和气生财',
            memorySummary: '耐心化解张嬢嬢看串价签的误会并送了把豌豆尖，老人家开心得很',
          },
        ],
      },
    ],
  },
];

const META_KEY = 'life_director_state';

function pickWithoutRecent<T extends { id: string }>(items: T[], recentIds: string[]): T | null {
  if (items.length === 0) return null;
  const fresh = items.filter((item) => !recentIds.includes(item.id));
  const pool = fresh.length > 0 ? fresh : items;
  return pool[Math.floor(Math.random() * pool.length)] ?? null;
}

const MAX_DAILY_PERSONAL_TWISTS = 4;
const PERSONAL_TWIST_MIN_GAP_MS = 20 * 60_000;
const PERSONAL_TWIST_MAX_GAP_MS = 35 * 60_000;

function randomPersonalGapMs(): number {
  return (
    PERSONAL_TWIST_MIN_GAP_MS +
    Math.floor(Math.random() * (PERSONAL_TWIST_MAX_GAP_MS - PERSONAL_TWIST_MIN_GAP_MS + 1))
  );
}

/**
 * Zero-Token Local Life Director.
 * Schedules real-time active Chengdu life events (every 20–35 real min, up to 4/day)
 * & multi-character 2–3 stage mini-arcs (15–25 real min per stage),
 * persisting progress in `town_meta` and updating residents' isolated SQLite `life_state` + memories.
 */
export class TownLifeDirector {
  private db: TownDatabase;
  private state: LifeDirectorPersistedState;

  constructor(db: TownDatabase) {
    this.db = db;
    const loaded = db.loadJsonMeta<Partial<LifeDirectorPersistedState>>(META_KEY);
    this.state = {
      lastScheduledDay: typeof loaded?.lastScheduledDay === 'number' ? loaded.lastScheduledDay : 0,
      dailyPersonalCount:
        typeof loaded?.dailyPersonalCount === 'number' ? loaded.dailyPersonalCount : 0,
      nextPersonalEventAtMs:
        typeof loaded?.nextPersonalEventAtMs === 'number' ? loaded.nextPersonalEventAtMs : 0,
      nextNpcDeliveryAtMs:
        typeof loaded?.nextNpcDeliveryAtMs === 'number' ? loaded.nextNpcDeliveryAtMs : 0,
      recentEventIds: Array.isArray(loaded?.recentEventIds) ? loaded.recentEventIds : [],
      recentArcIds: Array.isArray(loaded?.recentArcIds) ? loaded.recentArcIds : [],
      activeArc:
        loaded?.activeArc && typeof loaded.activeArc.nextAdvanceAtMs === 'number'
          ? loaded.activeArc
          : null,
    };
  }

  getPersistedState(): LifeDirectorPersistedState {
    return this.state;
  }

  private save(): void {
    this.db.saveJsonMeta(META_KEY, this.state);
  }

  private getActiveArcParticipants(): Set<string> {
    if (!this.state.activeArc) return new Set();
    const curArc = COMMUNITY_MINI_ARCS.find((a) => a.id === this.state.activeArc?.arcId);
    return new Set(curArc?.participantIds ?? []);
  }

  /**
   * Called periodically by ResidentEngine ONLY while non-dormant (0 Token).
   * Uses real-time active pacing: 20–35 real minutes per personal twist (max 4/day),
   * and 15–25 real minutes per multi-character mini-arc stage.
   */
  tick(params: {
    day: number;
    minuteOfDay: number;
    nowMs: number;
    getMemory: (residentId: string) => ResidentMemoryStore | null;
    isResidentBusy?: (residentId: string) => boolean;
    activeDeliveryCount?: number;
  }): DirectorAction[] {
    const actions: DirectorAction[] = [];

    // 1. Fresh calendar day: start 1 mini-arc (if none running) + 1 personal twist, then schedule next in 20–35 min
    if (this.state.lastScheduledDay < params.day) {
      this.state.lastScheduledDay = params.day;
      this.state.dailyPersonalCount = 0;

      if (!this.state.activeArc) {
        const arc = pickWithoutRecent(COMMUNITY_MINI_ARCS, this.state.recentArcIds);
        if (arc) {
          actions.push(
            ...this.startArcInternal(
              arc,
              params.day,
              params.minuteOfDay,
              params.nowMs,
              params.getMemory,
              params.isResidentBusy,
            ),
          );
        }
      }

      const arcParticipants = this.getActiveArcParticipants();
      const eligible = PERSONAL_LIFE_EVENTS.filter(
        (e) => !arcParticipants.has(e.residentId) && !params.isResidentBusy?.(e.residentId),
      );
      const first = pickWithoutRecent(eligible, this.state.recentEventIds);
      if (first) {
        actions.push(
          ...this.applyPersonalEvent(first, params.day, params.minuteOfDay, params.nowMs, params.getMemory),
        );
        this.state.dailyPersonalCount = 1;
      }
      this.state.nextPersonalEventAtMs = params.nowMs + randomPersonalGapMs();
      this.save();
    } else if (
      this.state.dailyPersonalCount < MAX_DAILY_PERSONAL_TWISTS &&
      this.state.nextPersonalEventAtMs > 0 &&
      params.nowMs >= this.state.nextPersonalEventAtMs
    ) {
      // 2. Real-time active pacing: trigger another personal twist every 20–35 real minutes
      const arcParticipants = this.getActiveArcParticipants();
      const eligible = PERSONAL_LIFE_EVENTS.filter(
        (e) => !arcParticipants.has(e.residentId) && !params.isResidentBusy?.(e.residentId),
      );
      const nextEvt = pickWithoutRecent(eligible, this.state.recentEventIds);
      if (nextEvt) {
        actions.push(
          ...this.applyPersonalEvent(nextEvt, params.day, params.minuteOfDay, params.nowMs, params.getMemory),
        );
        this.state.dailyPersonalCount += 1;
      }
      this.state.nextPersonalEventAtMs = params.nowMs + randomPersonalGapMs();
      this.save();
    }

    // 3. Advance active multi-character mini-arc stage after 15–25 real minutes
    if (this.state.activeArc && params.nowMs >= this.state.activeArc.nextAdvanceAtMs) {
      const arc = COMMUNITY_MINI_ARCS.find((a) => a.id === this.state.activeArc?.arcId);
      const nextIdx = this.state.activeArc.stageIndex + 1;
      if (!arc || nextIdx >= arc.stages.length) {
        if (arc) {
          for (const pid of arc.participantIds) {
            const mem = params.getMemory(pid);
            mem?.updateLifeState({ activeArcId: null, activeArcSummary: null }, params.nowMs);
          }
        }
        this.state.activeArc = null;
        this.save();
      } else {
        actions.push(
          ...this.applyArcStage(
            arc,
            nextIdx,
            params.day,
            params.minuteOfDay,
            params.nowMs,
            params.getMemory,
            params.isResidentBusy,
          ),
        );
        this.save();
      }
    }

    // 4. 0-Token NPC self-ordering via Town Delivery when queue is light (<= 1 active order)
    const hour = Math.floor((params.minuteOfDay % 1440) / 60);
    if (this.state.nextNpcDeliveryAtMs === 0) {
      this.state.nextNpcDeliveryAtMs = params.nowMs + (8 + Math.floor(Math.random() * 8)) * 60_000;
      this.save();
    } else if (
      params.nowMs >= this.state.nextNpcDeliveryAtMs &&
      hour >= 9 &&
      hour <= 22 &&
      (params.activeDeliveryCount ?? 0) <= 1
    ) {
      const orderer = pickNpcSelfOrderer(hour);
      if (orderer) {
        actions.push({
          residentId: orderer.residentId,
          overrideLandmarkId: '',
          overrideActivity: '',
          npcDeliveryOrder: orderer,
        });
      }
      this.state.nextNpcDeliveryAtMs = params.nowMs + (12 + Math.floor(Math.random() * 11)) * 60_000;
      this.save();
    }

    return actions;
  }

  /** Manually trigger a specific personal event (useful for deterministic unit tests). */
  triggerPersonalEventById(
    eventId: string,
    day: number,
    minuteOfDay: number,
    nowMs: number,
    getMemory: (residentId: string) => ResidentMemoryStore | null,
  ): DirectorAction[] {
    const evt = PERSONAL_LIFE_EVENTS.find((e) => e.id === eventId);
    if (!evt) return [];
    const res = this.applyPersonalEvent(evt, day, minuteOfDay, nowMs, getMemory);
    this.save();
    return res;
  }

  /** Manually start a specific multi-character mini-arc (useful for deterministic unit tests). */
  startArcById(
    arcId: string,
    day: number,
    minuteOfDay: number,
    nowMs: number,
    getMemory: (residentId: string) => ResidentMemoryStore | null,
  ): DirectorAction[] {
    const arc = COMMUNITY_MINI_ARCS.find((a) => a.id === arcId);
    if (!arc) return [];
    const res = this.startArcInternal(arc, day, minuteOfDay, nowMs, getMemory);
    this.save();
    return res;
  }

  private startArcInternal(
    arc: MiniArcDef,
    day: number,
    minuteOfDay: number,
    nowMs: number,
    getMemory: (residentId: string) => ResidentMemoryStore | null,
    isResidentBusy?: (residentId: string) => boolean,
  ): DirectorAction[] {
    this.state.recentArcIds = [...this.state.recentArcIds.filter((id) => id !== arc.id), arc.id].slice(-3);
    return this.applyArcStage(arc, 0, day, minuteOfDay, nowMs, getMemory, isResidentBusy);
  }

  private applyArcStage(
    arc: MiniArcDef,
    stageIndex: number,
    day: number,
    minuteOfDay: number,
    nowMs: number,
    getMemory: (residentId: string) => ResidentMemoryStore | null,
    isResidentBusy?: (residentId: string) => boolean,
  ): DirectorAction[] {
    const stage = arc.stages[stageIndex];
    if (!stage) return [];
    const stageRealMinutes = Math.max(15, Math.min(25, Math.round(stage.virtualDurationMinutes / 5)));
    const totalMinutes = day * 1440 + Math.floor(minuteOfDay);
    const endTotal = totalMinutes + stageRealMinutes;
    const endDay = Math.floor(endTotal / 1440);
    const endMin = endTotal % 1440;

    this.state.activeArc = {
      arcId: arc.id,
      stageIndex,
      nextAdvanceAtMs: nowMs + stageRealMinutes * 60_000,
    };

    const actions: DirectorAction[] = [];
    const stageTag = `《${arc.title}》第${stageIndex + 1}/${arc.stages.length}幕：${stage.summary}`;

    for (const beat of stage.beats) {
      const mem = getMemory(beat.residentId);
      if (!mem) continue;
      const busyWithHuman = Boolean(isResidentBusy?.(beat.residentId));
      mem.updateLifeState(
        busyWithHuman
          ? {
              activeArcId: arc.id,
              activeArcSummary: stageTag,
            }
          : {
              mood: beat.mood,
              moodUntilMs: nowMs + 180 * 60_000,
              bodyCondition: beat.bodyCondition ?? 'healthy',
              bodyUntilMs: beat.bodyCondition ? nowMs + 180 * 60_000 : 0,
              obsession: beat.obsession,
              obsessionKey: `${arc.id}_s${stageIndex}_${beat.residentId}`,
              obsessionImportance: 9,
              obsessionUntilMs: nowMs + 240 * 60_000,
              overrideLandmarkId: beat.overrideLandmarkId,
              overrideActivity: beat.overrideActivity,
              overrideUntilDay: endDay,
              overrideUntilMinute: endMin,
              activeArcId: arc.id,
              activeArcSummary: stageTag,
            },
        nowMs,
      );
      mem.addMemory({
        kind: 'event',
        summary: beat.memorySummary,
        importance: 9,
        createdAt: nowMs,
      });
      if (!busyWithHuman) {
        actions.push({
          residentId: beat.residentId,
          overrideLandmarkId: beat.overrideLandmarkId,
          overrideActivity: beat.overrideActivity,
        });
      }
    }

    if (actions.length > 0) {
      const lead = stage.beats[0];
      const witness = pickWitnessFor(arc.participantIds);
      const hookText =
        lead?.gossipHook ??
        `刚在街面上撞见《${arc.title}》那边闹热得很，${stage.summary}，有空的街坊可以去瞅瞅！`;
      actions[0].feedPost = {
        category: 'mini_arc',
        authorId: witness.id,
        authorName: witness.name,
        content: `哎哟各位街坊，${hookText}，搞啥子哦？`,
        landmarkId: lead?.overrideLandmarkId ?? null,
        residentIds: stage.beats.map((b) => b.residentId),
      };
    }
    return actions;
  }

  private applyPersonalEvent(
    evt: PersonalLifeEventDef,
    day: number,
    minuteOfDay: number,
    nowMs: number,
    getMemory: (residentId: string) => ResidentMemoryStore | null,
  ): DirectorAction[] {
    const mem = getMemory(evt.residentId);
    if (!mem) return [];
    this.state.recentEventIds = [...this.state.recentEventIds.filter((id) => id !== evt.id), evt.id].slice(-8);

    const overrideRealMinutes = Math.max(25, Math.min(45, Math.round(evt.overrideVirtualMinutes / 5)));
    const totalMinutes = day * 1440 + Math.floor(minuteOfDay);
    const endTotal = totalMinutes + overrideRealMinutes;
    const endDay = Math.floor(endTotal / 1440);
    const endMin = endTotal % 1440;
    const untilMs = nowMs + overrideRealMinutes * 60_000;

    mem.updateLifeState(
      {
        mood: evt.mood,
        moodUntilMs: untilMs,
        bodyCondition: evt.bodyCondition,
        bodyUntilMs: evt.bodyCondition !== 'healthy' ? untilMs : 0,
        obsession: evt.obsession,
        obsessionKey: evt.id,
        obsessionImportance: evt.importance,
        obsessionUntilMs: untilMs,
        overrideLandmarkId: evt.overrideLandmarkId,
        overrideActivity: evt.overrideActivity,
        overrideUntilDay: endDay,
        overrideUntilMinute: endMin,
      },
      nowMs,
    );
    mem.addMemory({
      kind: 'event',
      summary: evt.memorySummary,
      importance: evt.importance,
      createdAt: nowMs,
    });
    const witness = pickWitnessFor([evt.residentId]);
    const mainName = RESIDENT_SHORT_NAMES[evt.residentId] ?? '街坊';
    return [
      {
        residentId: evt.residentId,
        overrideLandmarkId: evt.overrideLandmarkId,
        overrideActivity: evt.overrideActivity,
        feedPost: {
          category: 'life_event',
          authorId: witness.id,
          authorName: witness.name,
          content: `刚刚路过撞见个事：${evt.gossipHook}。`,
          landmarkId: evt.overrideLandmarkId,
          residentIds: [evt.residentId],
          privateVent:
            evt.residentId === 'res_lele'
              ? undefined
              : {
                  residentId: evt.residentId,
                  residentName: mainName,
                  content: `唉，实在憋不住来群里吐个槽：${evt.memorySummary}…`,
                },
        },
      },
    ];
  }
}

const RESIDENT_SHORT_NAMES: Record<string, string> = {
  res_wang_laoban: '王老板',
  res_zhang_niangniang: '张嬢嬢',
  res_liu_daye: '刘大爷',
  res_chen_hao: '小陈',
  res_li_daifu: '李大夫',
  res_zhou_pianjing: '周片警',
  res_zhao_jie: '赵姐',
  res_sun_ting: '小孙',
  res_lin_xiaoyu: '小林',
  res_xiaobao: '冰粉小宝',
  res_lele: '乐乐',
  res_lu_fei: '骑手阿飞',
};

const NPC_SELF_ORDER_CANDIDATES: Array<{
  residentId: string;
  items: DeliveryItemId[];
  notes: string[];
}> = [
  { residentId: 'res_chen_hao', items: ['chuanchuan', 'fresh_cake', 'egg_waffle'], notes: ['放工位边就行，谢啦', '微辣多加点土豆片'] },
  { residentId: 'res_lin_xiaoyu', items: ['fresh_cake', 'bingfen', 'jasmine_tea'], notes: ['少糖冰一点哈', '谢谢阿飞小哥'] },
  { residentId: 'res_sun_ting', items: ['jasmine_tea', 'fresh_cake', 'egg_waffle'], notes: ['忙着叫号，直接递过来就行'] },
  { residentId: 'res_li_daifu', items: ['jasmine_tea', 'egg_waffle'], notes: ['不要放辣椒，清淡点'] },
  { residentId: 'res_wang_laoban', items: ['egg_waffle', 'chuanchuan'], notes: ['拿来茶馆口，顺便喝口茶'] },
  { residentId: 'res_zhang_niangniang', items: ['bingfen', 'fresh_cake'], notes: ['给乐乐带一份甜点的'] },
  { residentId: 'res_zhao_jie', items: ['chuanchuan', 'bingfen'], notes: ['放店门口就好'] },
  { residentId: 'res_zhou_pianjing', items: ['jasmine_tea', 'egg_waffle'], notes: ['巡逻歇脚解解渴'] },
];

function pickNpcSelfOrderer(
  hour: number,
): { residentId: string; itemId: DeliveryItemId; note: string } | null {
  const c = NPC_SELF_ORDER_CANDIDATES[Math.floor(Math.random() * NPC_SELF_ORDER_CANDIDATES.length)];
  if (!c) return null;
  const preferred: DeliveryItemId =
    hour >= 18
      ? (c.items.find((i) => i === 'chuanchuan' || i === 'bingfen') ?? c.items[0])
      : hour >= 13 && hour < 17
        ? (c.items.find((i) => i === 'jasmine_tea' || i === 'fresh_cake' || i === 'bingfen') ?? c.items[0])
        : c.items[Math.floor(Math.random() * c.items.length)];
  const note = c.notes[Math.floor(Math.random() * c.notes.length)] ?? '';
  return { residentId: c.residentId, itemId: preferred, note };
}

const STREET_WITNESSES = [
  { id: 'res_zhang_niangniang', name: '张嬢嬢' },
  { id: 'res_wang_laoban', name: '王老板' },
  { id: 'res_xiaobao', name: '冰粉小宝' },
  { id: 'res_zhao_jie', name: '赵姐' },
];

function pickWitnessFor(excludeIds: string[]): { id: string; name: string } {
  const candidates = STREET_WITNESSES.filter((w) => !excludeIds.includes(w.id));
  const pool = candidates.length > 0 ? candidates : STREET_WITNESSES;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** 0-Token positive ripple post when a player successfully comforts/resolves a resident's obsession. */
export function buildResolvedFeedPost(
  residentId: string,
  residentName: string,
  helperName: string,
  areaName: string,
  landmarkId: string | null,
): DirectorFeedPost {
  const witness = pickWitnessFor([residentId]);
  return {
    category: 'resolved',
    authorId: witness.id,
    authorName: witness.name,
    content: `刚才看见${residentName}在${areaName}跟${helperName}聊完后精气神回来咯，眉头都舒展开了，这下总算踏实咯！`,
    landmarkId,
    residentIds: [residentId],
  };
}

/** Find a punchy secondhand gossip line for a resident's current obsession, if any. */
export function buildSecondhandGossip(
  speakerNickname: string,
  obsessionKey: string | null,
  obsessionText: string,
): string {
  if (obsessionKey) {
    const evt = PERSONAL_LIFE_EVENTS.find((e) => e.id === obsessionKey);
    if (evt) return evt.gossipHook;
    for (const arc of COMMUNITY_MINI_ARCS) {
      for (const stage of arc.stages) {
        for (const beat of stage.beats) {
          if (`${arc.id}_s${stage.stageIndex}_${beat.residentId}` === obsessionKey && beat.gossipHook) {
            return beat.gossipHook;
          }
        }
      }
    }
  }
  return `听${speakerNickname}聊起近况：${obsessionText.slice(0, 60)}`;
}
