import lakePhoto from '@/assets/trips/west-lake.webp'
import gardenPhoto from '@/assets/trips/fish-garden.webp'
import bridgePhoto from '@/assets/trips/bridge.webp'
import pagodaPhoto from '@/assets/trips/pagoda.webp'

export const demoTrip = {
  slug: 'west-lake-weekend',
  title: '沿着西湖走两天',
  start: '2026-10-17',
  end: '2026-10-18',
  cover: lakePhoto,
  stopCount: 8,
  days: [
    {
      id: 'north-shore',
      date: '2026-10-17',
      stops: [
        { id: 'xiling', name: '西泠桥', coordinates: [120.1334, 30.2558], time: '09:00', note: '从北山街拐下去，湖边还没热闹起来。过桥后找一块临水的石阶坐一会儿。', photos: [lakePhoto, bridgePhoto] },
        { id: 'autumn-moon', name: '平湖秋月', coordinates: [120.1423, 30.2538], time: '10:10', note: '沿孤山路走到伸进湖里的平台，隔着水面能望见南岸。', photos: [] },
        { id: 'broken-bridge', name: '断桥', coordinates: [120.1521, 30.2597], time: '11:20', note: '经过白堤，到桥上回头看一眼刚走过的路。', photos: [bridgePhoto] },
        { id: 'hubin', name: '湖滨', coordinates: [120.1631, 30.2527], time: '16:40', note: '下午留给湖边。从长椅上等到天色变蓝，再往城里走。', photos: [] },
      ],
    },
    {
      id: 'south-shore',
      date: '2026-10-18',
      stops: [
        { id: 'willows', name: '柳浪闻莺', coordinates: [120.1583, 30.2395], time: '09:30', note: '第二天从南岸出发，沿着柳树投在水里的影子往西走。', photos: [] },
        { id: 'leifeng', name: '雷峰塔', coordinates: [120.1496, 30.2332], time: '11:15', note: '在塔下歇脚。天气好的时候，这里能认出昨天经过的白堤。', photos: [pagodaPhoto] },
        { id: 'su-causeway', name: '苏堤南口', coordinates: [120.1419, 30.2308], time: '14:00', note: '在南口折向西边，挑一条有树荫的小路。', photos: [] },
        { id: 'fish-garden', name: '花港观鱼', coordinates: [120.1378, 30.2334], time: '15:20', note: '绕着池子慢慢走一圈，把这两天的最后一站留给水边。', photos: [gardenPhoto] },
      ],
    },
  ],
  legs: [
    { from: 'xiling', to: 'autumn-moon', mode: 'walk', path: [[120.1334, 30.2558], [120.1341, 30.2551], [120.1366, 30.2545], [120.1391, 30.2542], [120.1423, 30.2538]] },
    { from: 'autumn-moon', to: 'broken-bridge', mode: 'walk', path: [[120.1423, 30.2538], [120.1431, 30.2541], [120.1476, 30.2569], [120.1502, 30.2584], [120.1521, 30.2597]] },
    { from: 'broken-bridge', to: 'hubin', mode: 'walk', path: [[120.1521, 30.2597], [120.1544, 30.2612], [120.1574, 30.2611], [120.1602, 30.2588], [120.1625, 30.2551], [120.1631, 30.2527]] },
    { from: 'hubin', to: 'willows', mode: 'taxi', approximate: true },
    { from: 'willows', to: 'leifeng', mode: 'walk', path: [[120.1583, 30.2395], [120.1568, 30.2377], [120.1550, 30.2366], [120.1531, 30.2362], [120.1510, 30.2347], [120.1496, 30.2332]] },
    { from: 'leifeng', to: 'su-causeway', mode: 'walk', path: [[120.1496, 30.2332], [120.1482, 30.2319], [120.1458, 30.2311], [120.1438, 30.2307], [120.1419, 30.2308]] },
    { from: 'su-causeway', to: 'fish-garden', mode: 'walk', path: [[120.1419, 30.2308], [120.1416, 30.2324], [120.1405, 30.2331], [120.1391, 30.2330], [120.1378, 30.2334]] },
  ],
}
