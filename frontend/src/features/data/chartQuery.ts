import type { ChartQuery, ColumnSchema, DatasetSchema } from "../../api/contracts";

export const operations = {
  count: "记录数", average: "平均值", sum: "总和", minimum: "最小值", maximum: "最大值", histogram: "直方图",
} as const;

export function chartFields(columns: ColumnSchema[]) {
  const eligible = columns.filter(c => !c.sensitive && c.name.length <= 255 &&
    !["excluded", "entity_key", "identifier", "text"].includes(c.analysis_role));
  return {
    groups: eligible.filter(c => ["integer", "float", "boolean", "string"].includes(c.physical_type) &&
      ["categorical", "boolean", "ordinal", "geographic_code"].includes(c.semantic_type)),
    numbers: eligible.filter(c => ["integer", "float"].includes(c.physical_type) &&
      ["numeric", "currency", "percentage"].includes(c.semantic_type)),
  };
}

// Only accept complete, unambiguous questions against the current field list.
// The server receives a structured query, never the text or executable expressions.
export function parseQuestion(text: string, schema: DatasetSchema): ChartQuery | null {
  const { groups, numbers } = chartFields(schema.columns);
  const normalize = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  const prompt = normalize(text).replace(/[?？。]$/, "");
  const candidates: ChartQuery[] = [];
  const revision = schema.revision;
  for (const { name } of numbers) {
    const field = normalize(name);
    if ([field + "分布", field + "的分布", field + "直方图"].includes(prompt)) {
      candidates.push({ revision, dimension: name, aggregation: "histogram" });
    }
  }
  for (const { name } of groups) {
    const prefix = "按" + normalize(name);
    if (!prompt.startsWith(prefix)) continue;
    const tail = prompt.slice(prefix.length);
    if (["计数", "统计行数", "统计记录数", "记录数"].includes(tail)) {
      candidates.push({ revision, dimension: name, aggregation: "count" });
    }
    for (const measure of numbers) {
      const field = normalize(measure.name);
      for (const aggregation of ["sum", "average", "maximum", "minimum"] as const) {
        const suffix = operations[aggregation];
        const phrases = [field + suffix, field + "的" + suffix, suffix + field];
        if (aggregation === "average") phrases.push("平均" + field);
        if (aggregation === "sum") phrases.push(field + "求和");
        if (phrases.some(p => tail === p || tail === "统计" + p || tail === "计算" + p)) {
          candidates.push({ revision, dimension: name, aggregation, measure: measure.name });
        }
      }
    }
  }
  return candidates.length === 1 ? candidates[0]! : null;
}
