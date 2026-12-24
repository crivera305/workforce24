/**
 * Minimal Prometheus exposition metrics registry (zero external dependencies).
 * Renders the text format 0.0.4 served from `GET /api/metrics`.
 */

export type MetricLabels = Record<string, string | number | boolean | null | undefined>;

export type Counter = {
  inc(labels?: MetricLabels, value?: number): void;
};

export type Gauge = {
  set(value: number, labels?: MetricLabels): void;
  inc(labels?: MetricLabels, value?: number): void;
  dec(labels?: MetricLabels, value?: number): void;
};

export type Histogram = {
  observe(value: number, labels?: MetricLabels): void;
};

const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60];

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return String(value === 0 ? 0 : value);
}

function labelSignature(
  labelNames: string[],
  labels: MetricLabels = {},
): { key: string; values: Record<string, string> } {
  const values: Record<string, string> = {};
  for (const name of labelNames) {
    const raw = labels[name];
    values[name] = raw === undefined || raw === null ? "" : String(raw);
  }
  const key = labelNames.map((name) => `${name}=${values[name]}`).join("\u0001");
  return { key, values };
}

function renderLabelSet(
  labelNames: string[],
  values: Record<string, string>,
  extra?: Record<string, string>,
): string {
  const parts: string[] = [];
  for (const name of labelNames) {
    parts.push(`${name}="${escapeLabelValue(values[name] ?? "")}"`);
  }
  if (extra) {
    for (const [name, value] of Object.entries(extra)) {
      parts.push(`${name}="${escapeLabelValue(value)}"`);
    }
  }
  return parts.length ? `{${parts.join(",")}}` : "";
}

abstract class MetricBase {
  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: string[],
  ) {}

  protected header(type: string): string[] {
    const help = this.help.replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
    return [`# HELP ${this.name} ${help}`, `# TYPE ${this.name} ${type}`];
  }

  abstract render(): string[];
}

class CounterMetric extends MetricBase implements Counter {
  private samples = new Map<string, { labels: Record<string, string>; value: number }>();

  inc(labels: MetricLabels = {}, value = 1): void {
    if (!Number.isFinite(value)) return;
    const { key, values } = labelSignature(this.labelNames, labels);
    const sample = this.samples.get(key) ?? { labels: values, value: 0 };
    sample.value += value;
    this.samples.set(key, sample);
  }

  render(): string[] {
    const lines = this.header("counter");
    for (const sample of this.samples.values()) {
      lines.push(
        `${this.name}${renderLabelSet(this.labelNames, sample.labels)} ${formatNumber(sample.value)}`,
      );
    }
    return lines;
  }
}

class GaugeMetric extends MetricBase implements Gauge {
  private samples = new Map<string, { labels: Record<string, string>; value: number }>();
  private readonly collect?: () => number;

  constructor(name: string, help: string, labelNames: string[], opts?: { collect?: () => number }) {
    super(name, help, labelNames);
    this.collect = opts?.collect;
  }

  private sample(labels: MetricLabels): { labels: Record<string, string>; value: number } {
    const { key, values } = labelSignature(this.labelNames, labels);
    let sample = this.samples.get(key);
    if (!sample) {
      sample = { labels: values, value: 0 };
      this.samples.set(key, sample);
    }
    return sample;
  }

  set(value: number, labels: MetricLabels = {}): void {
    if (!Number.isFinite(value)) return;
    this.sample(labels).value = value;
  }

  inc(labels: MetricLabels = {}, value = 1): void {
    if (!Number.isFinite(value)) return;
    this.sample(labels).value += value;
  }

  dec(labels: MetricLabels = {}, value = 1): void {
    if (!Number.isFinite(value)) return;
    this.sample(labels).value -= value;
  }

  render(): string[] {
    const lines = this.header("gauge");
    if (this.collect && this.labelNames.length === 0) {
      try {
        lines.push(`${this.name} ${formatNumber(this.collect())}`);
      } catch {
        // Collection callback failures must never break /api/metrics.
      }
    }
    for (const sample of this.samples.values()) {
      lines.push(
        `${this.name}${renderLabelSet(this.labelNames, sample.labels)} ${formatNumber(sample.value)}`,
      );
    }
    return lines;
  }
}

class HistogramMetric extends MetricBase implements Histogram {
  private readonly buckets: number[];
  private samples = new Map<
    string,
    {
      labels: Record<string, string>;
      bucketCounts: number[];
      sum: number;
      count: number;
    }
  >();

  constructor(
    name: string,
    help: string,
    labelNames: string[],
    buckets: number[] = DEFAULT_BUCKETS,
  ) {
    super(name, help, labelNames);
    this.buckets = [...buckets]
      .filter((bound) => Number.isFinite(bound) && bound > 0)
      .sort((a, b) => a - b);
  }

  observe(value: number, labels: MetricLabels = {}): void {
    const observed = Number(value);
    if (!Number.isFinite(observed) || observed < 0) return;
    const { key, values } = labelSignature(this.labelNames, labels);
    let sample = this.samples.get(key);
    if (!sample) {
      sample = {
        labels: values,
        bucketCounts: new Array(this.buckets.length + 1).fill(0) as number[],
        sum: 0,
        count: 0,
      };
      this.samples.set(key, sample);
    }
    sample.count += 1;
    sample.sum += observed;
    let index = this.buckets.findIndex((bound) => observed <= bound);
    if (index === -1) index = this.buckets.length;
    for (let i = index; i <= this.buckets.length; i += 1) {
      sample.bucketCounts[i] += 1;
    }
  }

  render(): string[] {
    const lines = this.header("histogram");
    for (const sample of this.samples.values()) {
      this.buckets.forEach((bound, index) => {
        lines.push(
          `${this.name}_bucket${renderLabelSet(this.labelNames, sample.labels, {
            le: formatNumber(bound),
          })} ${sample.bucketCounts[index]}`,
        );
      });
      lines.push(
        `${this.name}_bucket${renderLabelSet(this.labelNames, sample.labels, {
          le: "+Inf",
        })} ${sample.bucketCounts[this.buckets.length]}`,
      );
      lines.push(
        `${this.name}_sum${renderLabelSet(this.labelNames, sample.labels)} ${formatNumber(sample.sum)}`,
      );
      lines.push(
        `${this.name}_count${renderLabelSet(this.labelNames, sample.labels)} ${sample.count}`,
      );
    }
    return lines;
  }
}

export class MetricsRegistry {
  private readonly metrics: MetricBase[] = [];
  private readonly names = new Set<string>();

  private register<T extends MetricBase>(metric: T): T {
    if (this.names.has(metric.name)) {
      throw new Error(`Metric "${metric.name}" is already registered.`);
    }
    this.names.add(metric.name);
    this.metrics.push(metric);
    return metric;
  }

  counter(name: string, help: string, labelNames: string[] = []): Counter {
    return this.register(new CounterMetric(name, help, [...labelNames]));
  }

  gauge(
    name: string,
    help: string,
    labelNames: string[] = [],
    opts?: { collect?: () => number },
  ): Gauge {
    return this.register(new GaugeMetric(name, help, [...labelNames], opts));
  }

  histogram(
    name: string,
    help: string,
    labelNames: string[] = [],
    buckets?: number[],
  ): Histogram {
    return this.register(new HistogramMetric(name, help, [...labelNames], buckets));
  }

  render(): string {
    const lines = this.metrics.flatMap((metric) => metric.render());
    return `${lines.join("\n")}\n`;
  }

  clear(): void {
    this.metrics.length = 0;
    this.names.clear();
  }
}

const PROCESS_START_TIME_SECONDS = Math.floor(Date.now() / 1000);

export const metricsRegistry = new MetricsRegistry();

export const metrics = {
  httpRequestsTotal: metricsRegistry.counter(
    "teams_http_requests_total",
    "Total HTTP requests by method, route, and status code.",
    ["method", "route", "status"],
  ),
  httpRequestDurationSeconds: metricsRegistry.histogram(
    "teams_http_request_duration_seconds",
    "HTTP request duration in seconds by method and route.",
    ["method", "route"],
  ),
  httpRequestsInFlight: metricsRegistry.gauge(
    "teams_http_requests_in_flight",
    "Current in-flight HTTP requests.",
  ),
  executionsStartedTotal: metricsRegistry.counter(
    "teams_executions_started_total",
    "Workflow executions started by trigger.",
    ["trigger"],
  ),
  executionsFinishedTotal: metricsRegistry.counter(
    "teams_executions_finished_total",
    "Workflow executions finished by terminal status.",
    ["status"],
  ),
  executionDurationSeconds: metricsRegistry.histogram(
    "teams_execution_duration_seconds",
    "Workflow execution duration in seconds by terminal status.",
    ["status"],
  ),
  workflowStepsTotal: metricsRegistry.counter(
    "teams_workflow_steps_total",
    "Workflow step results by step type and status.",
    ["type", "status"],
  ),
  workflowStepDurationSeconds: metricsRegistry.histogram(
    "teams_workflow_step_duration_seconds",
    "Workflow step duration in seconds by step type and status.",
    ["type", "status"],
  ),
  errorsTotal: metricsRegistry.counter(
    "teams_errors_total",
    "Captured errors by component and error type.",
    ["component", "type"],
  ),
  backupRunsTotal: metricsRegistry.counter(
    "teams_backup_runs_total",
    "Scheduled/startup encrypted backup runs by trigger and status.",
    ["trigger", "status"],
  ),
  backupLastSuccessTimestampSeconds: metricsRegistry.gauge(
    "teams_backup_last_success_timestamp_seconds",
    "Unix timestamp of the last successful encrypted backup.",
    [],
  ),
  securityEventsTotal: metricsRegistry.counter(
    "teams_security_events_total",
    "Centralized security events recorded by severity.",
    ["severity"],
  ),
  securityAlertDeliveriesTotal: metricsRegistry.counter(
    "teams_security_alert_deliveries_total",
    "Security alert webhook delivery attempts by outcome.",
    ["status"],
  ),
  processResidentMemoryBytes: metricsRegistry.gauge(
    "teams_process_resident_memory_bytes",
    "Resident memory size in bytes.",
    [],
    { collect: () => process.memoryUsage().rss },
  ),
  processHeapUsedBytes: metricsRegistry.gauge(
    "teams_process_heap_used_bytes",
    "V8 heap used in bytes.",
    [],
    { collect: () => process.memoryUsage().heapUsed },
  ),
  processUptimeSeconds: metricsRegistry.gauge(
    "teams_process_uptime_seconds",
    "Process uptime in seconds.",
    [],
    { collect: () => process.uptime() },
  ),
  processStartTimeSeconds: metricsRegistry.gauge(
    "teams_process_start_time_seconds",
    "Process start time in seconds since the Unix epoch.",
    [],
    { collect: () => PROCESS_START_TIME_SECONDS },
  ),
  nodejsInfo: metricsRegistry.gauge(
    "teams_nodejs_info",
    "Node.js runtime version information.",
    ["version"],
  ),
};

metrics.nodejsInfo.set(1, { version: process.version });

export function renderMetrics(registry: MetricsRegistry = metricsRegistry): string {
  return registry.render();
}
