import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  BarController,
  BarElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Filler,
  Tooltip,
} from "chart.js";

/**
 * 注册本插件用到的 Chart.js 组件。
 *
 * 对应原包顶层的 `K.register(Jt, ut, Zt, Qt, te, Bt, jt, _e, we, er, sr)`：
 * 折线图（LineController / LineElement / PointElement）、柱状图（BarController / BarElement）、
 * 环形图（DoughnutController / ArcElement）、坐标轴（CategoryScale / LinearScale）、
 * 区域填充插件（Filler）与提示框插件（Tooltip）。
 *
 * 这里只注册实际用到的部分（等价于按需引入，不引入 chart.js/auto），
 * 避免把未使用的雷达图、极坐标图等控制器一起打进产物。
 */
let registered = false;

export function registerChartComponents(): void {
  if (registered) return;
  registered = true;
  Chart.register(
    LineController,
    LineElement,
    PointElement,
    BarController,
    BarElement,
    DoughnutController,
    ArcElement,
    CategoryScale,
    LinearScale,
    Filler,
    Tooltip,
  );
}

registerChartComponents();