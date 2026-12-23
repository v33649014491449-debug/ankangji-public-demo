// File-only public build. All answers and evidence come from the same
// reviewed set. Never fall through to the personal app's HTTP endpoints.
(function () {
  "use strict";
  const bundle = window.ankangjiExamples;
  if (!bundle?.samples || !bundle.lesson) return;
  const get = (obj, key) => Object.hasOwn(obj, key) ? obj[key] : undefined;
  const normalize = s => s.replace(/\s+/g,"").toUpperCase()
    .replace(/紅/g,"红").replace(/鐵/g,"铁").replace(/總/g,"总").replace(/膽/g,"胆");

  function query(sample, {question, metric}) {
    const {answers, byMetric, metrics} = sample;
    if (metric && get(byMetric, metric)) return byMetric[metric];
    const q = normalize(question);
    if (get(answers, question.trim())) return answers[question.trim()];
    const codes = q.match(/[A-Z]+\d+/g) || [];
    const items = metrics.items.filter(item => q.includes(normalize(item.label)) ||
      item.points.some(p => p.code && codes.includes(p.code.toUpperCase())));
    if (codes.some(code => !metrics.items.some(i => i.points.some(p => p.code === code)))) {
      throw new Error("报告中没有这个编号。请核对清单，或从上方选择指标。");
    }
    if (items.length > 1) {
      throw new Error("请一次查一个项目，或直接从上方选择指标。");
    }
    const item = items[0];
    const askDoctor = /问什么|問什麼|问医生|問醫生|复诊问题|覆診問題|提问|提問|问哪些|問哪些/.test(q);
    if (item) {
      const result = byMetric[item.key];
      if (askDoctor) return {...result, answer:"复诊提问 · " + item.label + "\n" + item.question,
        trace:[{label:"根据所选指标整理提问"}]};
      if (/原文|哪页|哪頁|位置|在哪|定位/.test(q)) {
        const code = codes[0] || item.points[0]?.code;
        const source = get(answers, code + " 原文在哪");
        if (source?.sources.length) return source;
      }
      return result;
    }
    if (/交接/.test(q)) return answers["幫我準備覆診交接"];
    if (/^(请|帮我|幫我)?(检查|核对|核验|核查)(报告)?(完整性)?[？?]?$/.test(q)) return answers["核验完整性"];
    if (askDoctor && /^(这次|下次|本次|帮我|幫我|请|复诊|覆診|该|应|要|问什么|問什麼|问医生|問醫生|提问|提問|问题|問題|哪些|[？?])+$/u.test(q))
      return answers["这次复诊该问什么？"];
    if (/^(请|帮我|看看|对比|比較|比较|全部|这次|两次|四年|跨年|的|报告|趋势|变化|有哪些|[？?])+$/.test(q)
        && /趋势|变化|对比|比較|比较/.test(q))
      return answers[sample.reports.length > 2 ? "对比全部报告趋势" : "对比两次报告"];
    throw new Error("演示仅支持示例报告。请输入完整指标名或编号，例如“空腹血糖”或“F01”。");
  }

  window.ankangjiDemo = function (path, data) {
    if (path === "/api/status") return {
      app_id:"healthwiki-stage-v3", demo:true, state:"manual", model:"示例规则", message:"仅用虚构样本",
      runtime:{network_enabled:false, privacy:"示例由安康纪按原件预先核对。你的查询只在浏览器中匹配，不上传，不调用云端模型。"},
      persistence:{enabled:false}
    };
    if (path === "/api/lesson") return bundle.lesson;
    if (path === "/api/sample" && get(bundle.samples, data.name))
      return {reports:bundle.samples[data.name].reports};
    const sample = Object.values(bundle.samples).find(s =>
      s.reports.length === data.docs?.length &&
      s.reports.every((r,i) => data.docs[i] === r.id && data.revisions?.[i] === r.revision));
    if (sample) {
      if (path === "/api/metrics") return sample.metrics;
      if (path === "/api/ask") return query(sample, data);
      if (path === "/api/cloud/preview") return sample.preview;
    }
    throw new Error("公网演示仅支持查看内置虚构报告。");
  };
}());
