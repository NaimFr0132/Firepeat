import { LineChart } from "echarts/charts";
import { GridComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";
import { num } from "./format";
import { cssVar, useTheme } from "./theme";

const FONT = '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Arial, sans-serif';
echarts.use([LineChart, GridComponent, MarkLineComponent, TooltipComponent, CanvasRenderer]);

export interface Point { t: string; min?: number | null; avg: number | null; max?: number | null }
interface Props { points: Point[]; unit: string; tz: string; label: string; limit?: number | null; range?: [number, number]; binary?: boolean; height?: number }

/** Garis rata-rata dengan rentang min sampai maks. Nilai kosong memutus garis, bukan disambung. */
export function TimeChart({ points, unit, tz, label, limit, range, binary, height = 320 }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    const instance = echarts.init(box.current!);
    chart.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(box.current!);
    return () => { observer.disconnect(); instance.dispose(); };
  }, []);

  useEffect(() => {
    const [ink, muted, line, water, high, raised] = ["--ink", "--muted", "--line", "--water", "--high", "--raised"].map(cssVar);
    const text = { color: muted, fontFamily: FONT, fontSize: 13 };
    const stamp = (v: number, seconds = false) => new Date(v).toLocaleString("id-ID", { timeZone: tz, day: seconds ? "numeric" : undefined, month: seconds ? "short" : undefined, hour: "2-digit", minute: "2-digit" });
    const time = (p: Point) => Date.parse(p.t);
    chart.current?.setOption({
      animation: false,
      grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
      tooltip: {
        trigger: "axis", backgroundColor: raised, borderColor: line, textStyle: { color: ink, fontFamily: FONT },
        formatter: (items: any) => {
          const p = points[items[0]?.dataIndex];
          if (!p) return "";
          const value = p.avg === null ? "Tidak ada data" : binary ? (p.avg ? "Terdeteksi" : "Tidak terdeteksi") : `${num(p.avg, 1)} ${unit}`;
          return `${stamp(time(p), true)}<br><b>${value}</b>${p.min != null && p.max != null && p.avg !== null ? `<br>${num(p.min, 1)} sampai ${num(p.max, 1)}` : ""}`;
        },
      },
      xAxis: { type: "time", axisLabel: { ...text, hideOverlap: true, formatter: (v: number) => stamp(v) }, axisLine: { lineStyle: { color: line } }, axisTick: { show: false } },
      yAxis: { type: "value", scale: !range, min: range?.[0], max: range?.[1], interval: binary ? 1 : undefined, axisLabel: { ...text, formatter: (v: number) => (binary ? (v ? "Ya" : "Tidak") : num(v, Number.isInteger(v) ? 0 : 1)) }, splitLine: { lineStyle: { color: line } } },
      series: [
        { type: "line", stack: "band", silent: true, symbol: "none", lineStyle: { opacity: 0 }, data: points.map((p) => [time(p), p.min ?? null]) },
        { type: "line", stack: "band", silent: true, symbol: "none", lineStyle: { opacity: 0 }, areaStyle: { color: water, opacity: 0.2 }, data: points.map((p) => [time(p), p.min != null && p.max != null ? p.max - p.min : null]) },
        {
          type: "line", step: binary ? "end" : false, showSymbol: false, connectNulls: false, lineStyle: { color: water, width: 2.5 }, itemStyle: { color: water },
          data: points.map((p) => [time(p), p.avg]), smooth: binary ? false : 0.25, smoothMonotone: "x",
          markLine: limit == null ? undefined : { symbol: "none", silent: true, lineStyle: { color: high, type: "dashed", width: 2 }, label: { formatter: `Batas ${num(limit)}`, position: "insideEndTop", color: high, fontFamily: FONT, fontSize: 13, fontWeight: 600 }, data: [{ yAxis: limit }] },
        },
      ],
    }, { notMerge: true });
  }, [points, unit, tz, limit, range?.[0], range?.[1], binary, theme]);

  return <div ref={box} role="img" aria-label={label} style={{ height }} className="w-full" />;
}
