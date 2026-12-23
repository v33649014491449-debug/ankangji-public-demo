(function () {
  "use strict";
  const publicDemo=document.documentElement.hasAttribute("data-public-demo");
  const maxReports=12;
  const state = { reports: [], active: "", page: 1, selected: "", metricOrigin: null, filter: "all", overrides: {}, textView: false, busy: false };
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (value) { return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) { return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); };
  async function request(path, options) {
    if (publicDemo) {
      if (!window.ankangjiDemo) throw new Error("示例加载不完整，请刷新页面。");
      return window.ankangjiDemo(path, options?.body ? JSON.parse(options.body) : {});
    }
    let response;
    try { response = await fetch(path, options || {}); }
    catch { throw new Error("本机服务未连接，请重新双击启动脚本后重试。"); }
    var body = await response.json().catch(function () { return {error: "本机返回了无法读取的结果。"}; });
    if (!response.ok) throw new Error(body.error || "请求失败。");
    return body;
  }
  function notice(message, error) {
    $("notice").hidden = !message; $("notice").textContent = message || ""; $("notice").className = error ? "error" : "";
  }
  function activeReport() { return state.reports.find(function (item) { return item.id === state.active; }); }
  const post = (name, data) => request("/api/" + name, {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)
  });
  const docIds = () => state.reports.map(r => r.id);
  const revisions = () => state.reports.map(r => r.revision ?? 0);
  const versions = () => state.reports.map(r => r.id + "." + r.revision).join("/");
  const pageData = () => activeReport()?.pages[state.page - 1];
  const editor = $("editor"), fields = Object.fromEntries([...editor.elements].filter(el => el.name).map(el => [el.name, editor.elements.namedItem(el.name)]));
  const reportName = r => r.metadata?.date || r.name;
  let status, historyRows = [], timer, busyCloud = false;

  // Only the built-in lesson is eligible. Never fall back to a network voice.
  function setupNarration(text) {
    const synth=window.speechSynthesis, control=$("listen");
    if (!synth || !window.SpeechSynthesisUtterance) return ()=>{};
    let current=null, voice;
    function discover() {
      voice=synth.getVoices().find(v=>v.localService && /^zh[-_]CN$/i.test(v.lang));
      control.hidden=!voice && !current;
    }
    function display(playing) {
      control.querySelector("span").textContent=playing?"停止":"听讲解";
      control.querySelector("use").setAttribute("href",playing?"#g-stop":"#g-volume");
      control.setAttribute("aria-pressed",String(playing));
    }
    function stop() {
      if (!current) return;
      current=null;
      synth.cancel();
      display(false);
    }
    discover();
    synth.addEventListener("voiceschanged",discover);
    window.addEventListener("pagehide",stop);
    document.addEventListener("visibilitychange",()=>{ if (document.hidden) stop(); });
    control.onclick=()=>{
      if (current) { stop(); return; }
      discover();
      if (!voice || $("welcome").hidden) return;
      const msg=new SpeechSynthesisUtterance(text());
      current=msg;
      msg.voice=voice; msg.lang=voice.lang; msg.rate=.92;
      msg.onend=()=>{ if (current===msg) { current=null; display(false); } };
      msg.onerror=()=>{
        if (current!==msg) return;
        msg.onend();
        $("feedback").textContent="本机暂时无法朗读，可以看上面的文字。";
      };
      display(true);
      try { synth.speak(msg); } catch { msg.onerror(); }
    };
    return stop;
  }

  function readLocal(storage,key) {
    try { return JSON.parse(window[storage].getItem(key)); } catch { return null; }
  }
  function writeLocal(storage,key,data) {
    try { window[storage].setItem(key,JSON.stringify(data)); return true; } catch { return false; }
  }
  function large(on) {
    document.documentElement.classList.toggle("large",on);
    $("larger").setAttribute("aria-pressed",String(on));
    $("larger").querySelector("span").textContent=on?"标准字号":"大字模式";
  }
  large(readLocal("localStorage","akj-large") === true);
  $("larger").onclick=()=>{
    const on=!document.documentElement.classList.contains("large");
    large(on);
    writeLocal("localStorage","akj-large",on);
  };

  // Lesson data comes from two local PDFs, without adding them to the archive.
  function setupHome(data) {
    const topics=data.items;
    const buttons=topics.map((item,i)=>{
      const b=document.createElement("button");
      b.dataset.topic=String(i);
      b.textContent=item.label;
      return b;
    });
    $("topics").replaceChildren(...buttons);
    $("lessonStatus").hidden=true;
    $("teaching").hidden=false;
    document.querySelector(".practice-actions").hidden=false;
    $("notes").hidden=false;
    const label=i=>topics[i].label;
    let active = 0, removed = null;
    const notes = new Set();
    const stop=setupNarration(()=>{
      const t=topics[active];
      return "这是虚构示例。"+label(active)+"。"+t.title+t.detail+"可以问医生，"+t.question;
    });
    function hint(step) {
      const prompts=[
        "点一个项目，看看两次记录。",
        "看第 1 页原文，对一对数字和单位。",
        "点「记到小纸条」，留住想问的话。"
      ];
      $("stepHint").textContent=prompts[step];
      document.querySelectorAll("[data-jump]").forEach((el,i)=>{
        if(i===step) el.setAttribute("aria-current","step");
        else el.removeAttribute("aria-current");
      });
    }
    const saved=readLocal("sessionStorage","akj-practice");
    if (Array.isArray(saved)) saved.filter(i=>Number.isInteger(i) && topics[i]).forEach(i=>notes.add(i));

    function mark() {
      const chosen=notes.has(active);
      $("remember").setAttribute("aria-pressed",String(chosen));
      $("remember").querySelector("span").textContent=chosen?"已记下，查看纸条":"记到小纸条";
      $("remember").querySelector("use").setAttribute("href",chosen?"#g-check":"#g-bookmark");
    }
    function show(i) {
      stop(); hint(1);
      active=i;
      const topic=topics[i];
      buttons.forEach((b,index)=>b.setAttribute("aria-pressed",String(index===i)));
      presentPoints($("sampleLines"),topic,true);
      $("why").textContent=topic.title;
      $("explain").textContent=topic.detail;
      $("lesson").classList.toggle("care",topic.state!=="comparable");
      $("suggested").textContent=topic.question;
      homeKey=topic.key;
      $("feedback").textContent="";
      mark();
    }
    function drawNotes() {
      const list=$("notesList");
      list.replaceChildren();
      for(const i of notes) {
        const li=document.createElement("li"), words=document.createElement("span"), remove=document.createElement("button");
        words.textContent=topics[i].question;
        remove.textContent="移除";
        remove.setAttribute("aria-label","移除"+label(i)+"的问题");
        remove.onclick=()=>{
          removed=i; notes.delete(i); drawNotes();
          $("noteStatus").textContent="已移除"+label(i)+"的问题。";
          $("undoNote").focus();
        };
        li.append(words,remove); list.append(li);
      }
      $("notesCount").textContent=notes.size+" 个问题";
      $("noNotes").hidden=!!notes.size;
      $("undoNote").hidden=removed===null;
      $("copyNote").hidden=!notes.size;
      $("noteStatus").textContent="";
      if (!writeLocal("sessionStorage","akj-practice",[...notes])) {
        $("noteLife").textContent="当前浏览器无法暂存，刷新前请先复制问题。";
      }
      mark();
    }
    buttons.forEach((b,i)=>b.onclick=()=>show(i));
    $("nextTopic").onclick=()=>{
      const i=(active+1)%topics.length;
      show(i);
      buttons[i].focus({preventScroll:true});
      $("topics").scrollIntoView({block:"nearest"});
    };
    $("remember").onclick=()=>{
      if(notes.has(active)) {
        $("notes").scrollIntoView({block:"nearest"});
        $("copyNote").focus({preventScroll:true});
        return;
      }
      hint(2);
      notes.add(active);
      if(removed===active) removed=null;
      drawNotes();
      $("stepHint").textContent="问题已记好，可以换一项继续看。";
      $("feedback").textContent="已记下"+label(active)+"的问题。还可以换一项看看。";
    };
    $("undoNote").onclick=()=>{
      if(removed===null) return;
      notes.add(removed); removed=null; drawNotes();
      $("noteStatus").textContent="已恢复刚才的问题。";
      $("notesList").lastElementChild.querySelector("button").focus();
    };
    $("copyNote").onclick=async()=>{
      const text="安康纪 · 虚构示例练习（仅供练习提问）\n"+[...notes].map((i,n)=>(n+1)+". "+topics[i].question).join("\n");
      try { await navigator.clipboard.writeText(text); $("noteStatus").textContent="已复制，粘贴到备忘录就能带走。"; }
      catch { $("noteStatus").textContent="浏览器未允许复制，请选中问题文字后手动复制。"; }
    };
    document.querySelectorAll("[data-jump]").forEach((b,i)=>b.onclick=()=>{
      hint(i);
      const target=$(b.dataset.jump);
      (target.id==="topics"?buttons[active]:target).focus({preventScroll:true});
      target.scrollIntoView({block:"center"});
    });
    show(0); drawNotes(); hint(0);
    return stop;
  }

  let stopNarration=()=>{}, homeKey="", lessonLoaded=false;
  async function loadLesson() {
    if (lessonLoaded) return;
    document.querySelector(".step-nav").inert=true;
    try {
      const lesson=await request("/api/lesson");
      if (!lesson.items?.length) throw new Error("虚构原件里没有读到项目。");
      stopNarration=setupHome(lesson);
      document.querySelector(".step-nav").inert=false;
      lessonLoaded=true;
    } catch (error) {
      $("lessonStatus").textContent=error.message+" 可直接选择右侧的任务。";
      const b=document.createElement("button");
      b.textContent="重读示例";
      b.onclick=loadLesson;
      $("lessonStatus").append(" ",b);
    }
  }

  // Lesson and report points use the same source renderer. Only real report
  // points can navigate to original pages in the active selection.
  function presentPoints(root, item, lesson=false) {
    const nodes = item.points.map((point,index)=>{
      const el = document.createElement(lesson?"div":"button");
      el.className="sample-reading";
      el.innerHTML='<span class="reading-date"><svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-list"/></svg><span></span><b></b></span>'+
        '<span class="digits"><strong></strong><span></span></span>'+
        '<span class="evidence"></span><span class="quotation"></span>';
      const text=(selector,value)=>{el.querySelector(selector).textContent=value;};
      const day=point.date || "";
      const short=day.replace(/^\d{4}-0?(\d+)-0?(\d+)$/, "$1 月 $2 日");
      const date=lesson?short:[day,point.time].filter(Boolean).join(" · ");
      text(".reading-date span",date||"报告 "+point.slot);
      text(".reading-date b",lesson?(index===0?"首次":"复诊"):(point.code||""));
      const value=point.status==="missing"?"未列数值":point.status==="review"?"待核对":point.value;
      text(".digits strong",value);
      text(".digits span",point.status==="verified"?point.unit:"");
      if (item.state==="unit") el.querySelector(".digits span").classList.add("different");
      el.classList.toggle("uncertain",point.status!=="verified");
      if (value.length>8) el.classList.add("long-value");
      const page="第 "+point.page+" 页";
      const location=point.line>=0?page+" · 第 "+(point.line+1)+" 行":page+" · 页面依据";
      text(".evidence",lesson?page+"原文":(point.manual?"人工核对 · ":"")+location+" ↗");
      text(".quotation",point.raw||(point.line<0 && !point.manual?"请回原页查找缺行":"本行按整页补录"));
      if (!lesson) {
        el.type="button";
        el.title="查看 "+point.label;
        el.onclick=()=>visitSource(point,el);
      }
      return el;
    });
    root.dataset.size=nodes.length===1?"single":nodes.length>2?"series":"pair";
    root.replaceChildren(...nodes);
  }

  let metricData=null, selectedKey="", metricGeneration=0;
  function visitSource(point, origin) {
    if (!editor.hidden || state.busy) return;
    const report=state.reports.find(r=>r.id===point.doc);
    if (!report || (report.revision??0)!==point.revision) return notice("报告已更新，请从档案回读。",true);
    state.returnFilter=null;
    showReport(point.doc,point.row,origin);
  }

  function buildFindings(data) {
    const root=$("findings");
    root.hidden=!data.findings.length;
    root.replaceChildren();
    if (root.hidden) return;
    const title=document.createElement("b");
    title.textContent=(publicDemo?"报告里的变化":"本机发现")+(data.findings.length>4?" · "+data.findings.length+" 项":"");
    root.append(title);
    const byKey=new Map(data.items.map(item=>[item.key,item]));
    for (const key of data.findings) {
      const item=byKey.get(key), b=document.createElement("button");
      b.type="button";
      b.dataset.finding=key;
      b.className=item.delta==null?"gap":"";
      b.append(item.label);
      const note=document.createElement("span");
      note.textContent=item.title;
      b.append(note);
      b.onclick=()=>selectMetric(key);
      root.append(b);
    }
  }

  function expandEvidence(on) {
    $("metricEvidence").hidden=!on;
    $("toggleEvidence").setAttribute("aria-expanded",String(on));
    $("toggleEvidence").textContent=on?"收起原文":"展开原文";
  }
  $("toggleEvidence").onclick=()=>expandEvidence($("metricEvidence").hidden);

  function sizeChart() {
    const chart=$("trendChart");
    const viewport=chart.parentElement;
    viewport.classList.toggle("more",chart.scrollWidth>viewport.clientWidth+1);
    viewport.scrollLeft=chart.scrollWidth;
  }
  new ResizeObserver(sizeChart).observe($("trendChart").parentElement);

  function paintTimeline(item) {
    const nodes=item.timeline, chart=$("trendChart");
    $("trendPanel").hidden=!nodes;
    chart.replaceChildren();
    expandEvidence(!nodes);
    if (!nodes) return;
    for (const b of $("findings").querySelectorAll("[data-finding]")) {
      b.setAttribute("aria-pressed",String(b.dataset.finding===item.key));
    }
    const scaled=nodes.some(n=>n.level!=null);
    const unit=scaled?item.points[nodes.find(n=>n.level!=null).indices[0]].unit:"";
    $("trendName").textContent=item.label+(unit?" · "+unit:"");
    $("trendPeriod").textContent=nodes[0].date.slice(0,4)+" – "+nodes.at(-1).date.slice(0,4)+" · "+nodes.length+" 次检验";
    $("trendCaption").textContent=scaled?"按次等距 · 点读数查原件":"分次查看 · 不在同一刻度连线";
    chart.classList.toggle("scaled",scaled);
    chart.style.setProperty("--visits",nodes.length);
    chart.parentElement.scrollLeft=0;
    const svgNS="http://www.w3.org/2000/svg";
    const lineLayer=document.createElementNS(svgNS,"svg");
    lineLayer.setAttribute("aria-hidden","true");
    lineLayer.setAttribute("viewBox","0 0 "+(100*nodes.length)+" 100");
    lineLayer.setAttribute("preserveAspectRatio","none");
    if (scaled) chart.append(lineLayer);
    nodes.forEach((node,i)=>{
      const point=item.points[node.indices[0]];
      const one=node.indices.length===1;
      const verified=one && point.status==="verified";
      const label=!point?"未找到":!one?"多条记录":!verified?"未列":point.value;
      const column=document.createElement(point?"button":"div");
      column.className="visit"+(verified?"":" gap");
      if (point) {
        column.type="button";
        column.dataset.trendPoint=i;
        column.onclick=()=>{
          if (one) visitSource(point,column);
          else {
            expandEvidence(true);
            $("metricEvidence").children[node.indices[0]].focus();
          }
        };
        column.setAttribute("aria-label",node.date+" "+label+" "+(verified?point.unit:"")+(one?" 查看原件":" 查看多条记录"));
      }
      const when=document.createElement("time");
      when.dateTime=node.date;
      const day=document.createElement("span");
      when.append(node.date.slice(0,4),day);
      day.textContent=node.date.slice(5);
      const value=document.createElement("strong");
      value.textContent=label;
      if (verified && (!scaled || node.level==null || point.unit!==unit)) {
        const unitLine=document.createElement("small");
        unitLine.textContent=point.unit;
        value.append(unitLine);
      }
      const diff=document.createElement("span");
      diff.textContent=!i?"首次记录":node.change!=null?node.change+(scaled && node.unit===unit?"":" "+node.unit):"未比较";
      if (node.reason) diff.title=node.note;
      if (scaled && node.level!=null) {
        const dot=document.createElement("i");
        dot.setAttribute("aria-hidden","true");
        dot.style.setProperty("--y",(100-(node.level??50))+"%");
        column.append(dot);
        if (node.change!=null && node.level!=null && nodes[i-1].level!=null) {
          const line=document.createElementNS(svgNS,"line");
          for (const [k,v] of Object.entries({x1:i*100-50,x2:i*100+50,y1:100-nodes[i-1].level,y2:100-node.level})) {
            line.setAttribute(k,v);
          }
          lineLayer.append(line);
        }
      }
      column.append(value,when,diff);
      chart.append(column);
    });
    sizeChart();
  }

  function paintMetric() {
    const item=metricData?.items.find(i=>i.key===selectedKey);
    if (!item) return;
    $("metricPicker").value=item.key;
    $("metricEvidence").scrollTop=0;
    presentPoints($("metricEvidence"),item);
    paintTimeline(item);
    const summary=$("metricSummary");
    summary.dataset.state=item.state;
    const headline=document.createElement("strong"), note=document.createElement("span");
    headline.textContent=item.delta==null?item.title:"差值 "+item.delta+" "+item.delta_unit;
    note.textContent=item.delta==null?item.detail:"后一次减前一次。差值只描述记录变化。";
    summary.replaceChildren(headline,note);
    if (item.timeline) {
      headline.textContent=item.title;
      note.textContent=(item.delta==null?"":"首末差值 "+item.delta+" "+item.delta_unit+"。")+item.detail;
    }
    $("metricQuestion").textContent="可以问医生　"+item.question;
    $("metricAsk").onclick=()=>{
      if (!state.busy && editor.hidden) {
        const question="查看「"+item.label.slice(0,360)+"」的记录和依据";
        $("question").value=question;
        ask(question,item.key);
      }
    };
  }
  function selectMetric(key) {
    if (!editor.hidden || state.busy || !metricData) {
      $("metricPicker").value=selectedKey;
      return;
    }
    if (selectedKey===key) return;
    selectedKey=key;
    const points=metricData.items.find(i=>i.key===key)?.points||[];
    if (state.selected && !points.some(p=>p.doc===state.active && p.row===state.selected)) {
      state.metricOrigin=null;
      state.selected="";
      renderSource();
      renderRows();
    }
    if ($("reply").dataset.metric) {
      $("reply").hidden=true;
      $("reply").replaceChildren();
      if ($("question").value===$("reply").dataset.query) $("question").value="";
      delete $("reply").dataset.metric;
      delete $("reply").dataset.query;
    }
    paintMetric();
  }
  $("metricPicker").onchange=e=>selectMetric(e.target.value);
  $("nextMetric").onclick=()=>{
    if(!metricData?.items.length) return;
    const index=($("metricPicker").selectedIndex+1)%metricData.items.length;
    selectMetric(metricData.items[index].key);
  };
  async function refreshMetrics(preferred) {
    const run=++metricGeneration, key=versions();
    const picker=$("metricPicker"), info=$("metricNotice");
    metricData=null;
    $("metrics").hidden=!state.reports.length;
    $("metricContent").hidden=true;
    $("findings").hidden=true;
    $("findings").replaceChildren();
    $("trendChart").replaceChildren();
    $("metricEvidence").replaceChildren();
    $("metricSummary").replaceChildren();
    $("metricQuestion").textContent="";
    $("metricCount").textContent="";
    $("metricHelp").textContent="";
    $("metricAsk").onclick=null;
    picker.replaceChildren(); picker.disabled=true;
    $("nextMetric").disabled=true;
    if(!state.reports.length) { selectedKey=""; return; }
    info.hidden=false;
    info.textContent="正在按原件整理指标…";
    try {
      const data=await post("metrics",{docs:docIds(),revisions:revisions()});
      if (run!==metricGeneration || versions()!==key) return;
      metricData=data;
      const {items,counts,issues}=data;
      if (!items.length) {
        info.textContent="尚未读到项目，请先对照原件补行。";
        return;
      }
      const total=counts.verified+counts.missing+counts.review;
      $("metricCount").textContent=items.length+" 项 · "+total+" 条记录"+
        (data.documents>=2 && data.ready?" · "+counts.comparable+(data.documents>2?" 项全程可比":" 项可比"):"");
      buildFindings(data);
      picker.replaceChildren(...items.map(item=>new Option(item.label,item.key)));
      picker.disabled=false;
      $("nextMetric").disabled=items.length<2;
      const target=preferred && items.find(i=>i.points.some(p=>p.doc===preferred.doc && p.row===preferred.row));
      if (target) selectedKey=target.key;
      else if (!items.some(i=>i.key===selectedKey)) selectedKey=items[0].key;
      $("metricContent").hidden=false;
      info.hidden=true;
      const stats=[counts.verified+" 条有读数"];
      if (counts.missing) stats.push(counts.missing+" 条未列");
      if (counts.review) stats.push(counts.review+" 条待核");
      $("metricHelp").textContent=issues.length?issues.join("、")+"。":
        (data.findings.length?"相邻差值只描述读数变化 · ":"点记录看原件 · ")+stats.join("，");
      paintMetric();
      renderDocuments();
    } catch (e) {
      if(run!==metricGeneration || versions()!==key) return;
      info.textContent=e.message+" 暂不展示旧结果。";
      const retry=document.createElement("button");
      retry.textContent="重新读取指标";
      retry.onclick=()=>refreshMetrics(preferred);
      info.append(" ",retry);
    }
  }

  function setupMetadata() {
    const dialog=$("metaDialog"), form=$("metaForm"), keys=["member","date","org","condition","reference"];
    let report, page=0, dirty=false, saving=false;
    const field=k=>form.elements.namedItem(k);
    function showPage() {
      $("metaImage").src=report.pages[page].image;
      $("metaPage").textContent=(page+1)+" / "+report.pages.length;
      $("metaPrev").disabled=!page;
      $("metaNext").disabled=page===report.pages.length-1;
      $("metaImage").parentElement.scrollTop=0;
    }
    $("metaPrev").onclick=()=>{page--;showPage();};
    $("metaNext").onclick=()=>{page++;showPage();};
    $("editMeta").onclick=()=>{
      if (!editor.hidden || state.busy) return;
      report=activeReport(); page=state.page-1; dirty=false;
      form.reset();
      $("metaIntro").textContent=report.name+" · 仅修改当前这份报告";
      $("metaError").hidden=true;
      for(const k of keys) field(k).value=report.metadata[k]||"";
      showPage();
      dialog.showModal();
    };
    form.oninput=e=>{
      if (e.target!==field("checked")) {
        field("checked").checked=false;
        dirty=true;
      }
    };
    async function close() {
      if (saving) return;
      if (!dirty || await decide("放弃报告信息修改？","本次填写的内容将丢失。","放弃修改")) {
        dialog.close();
      }
    }
    dialog.oncancel=e=>{e.preventDefault();close();};
    $("metaCancel").onclick=close;
    dialog.onclose=()=>{dirty=false;form.reset();$("metaImage").removeAttribute("src");};
    window.addEventListener("beforeunload",e=>{
      if (dialog.open && dirty) { e.preventDefault(); e.returnValue=""; }
    });
    form.onsubmit=async e=>{
      e.preventDefault();
      if (saving || report!==activeReport()) return;
      const metadata=Object.fromEntries(keys.map(k=>[k,field(k).value]));
      saving=true; form.inert=true;
      try {
        const updated=await post("metadata",{metadata,doc:report.id,revision:report.revision??0,
          checked:field("checked").checked});
        dialog.close();
        openReports(state.reports.map(r=>r.id===updated.id?updated:r),updated.id);
        notice("报告信息已核对，请检查记录后重新确认整表。");
      } catch (error) {
        $("metaError").hidden=false;
        $("metaError").textContent=error.message;
      } finally { saving=false; form.inert=false; }
    };
  }
  setupMetadata();


  function decide(title, body, action) {
    const d = $("decision");
    $("decisionTitle").textContent = title;
    $("decisionText").textContent = body;
    $("go").textContent = action;
    $("stay").textContent=action==="放弃修改"?"继续填写":"取消";
    $("stay").onclick = () => d.close("cancel");
    $("go").onclick = () => d.close("ok");
    d.returnValue = "";
    d.showModal();
    return new Promise(resolve => d.addEventListener("close", () => resolve(d.returnValue === "ok"), {once:true}));
  }

  async function perform(task, message = "") {
    if (state.busy) return;
    state.busy = true;
    document.body.classList.add("waiting");
    notice(message);
    try { await task(); }
    catch (e) { notice(e.message, true); }
    finally { state.busy = false; document.body.classList.remove("waiting"); }
  }

  function showReport(id, rowId = "", origin = null) {
    stopNarration();
    state.active = id;
    const r = activeReport(), row = r?.rows.find(x => x.id === rowId);
    state.selected = rowId;
    state.metricOrigin=origin;
    state.page = row?.page || 1;
    if (!rowId || state.returnFilter == null) state.filter = "all";
    else state.filter=state.returnFilter;
    state.textView = false;
    $("paper").classList.remove("zoomed");
    $("zoom").textContent = "放大原件";
    $("zoom").setAttribute("aria-pressed", "false");
    $("ocrResult").hidden = true;
    $("welcome").hidden = !!r;
    $("desk").hidden = !r;
    if (r) render();
    if (!rowId) state.returnFilter=null;
    if (row) {
      const match=metricData?.items.find(i=>i.points.some(p=>p.doc===id && p.row===rowId));
      if (match && selectedKey!==match.key) selectMetric(match.key);
      $("returnRow").focus({preventScroll:true});
      requestAnimationFrame(() => {
        const box = $("boxes").querySelector(".selected");
        if (box) box.scrollIntoView({block:"center",inline:"center"});
        else $("source").scrollIntoView({block:"start"});
      });
    }
  }

  function clearAnswers() {
    ["reply","cloudReply"].forEach(id => { $(id).hidden = true; $(id).replaceChildren(); });
    delete $("reply").dataset.metric;
    delete $("reply").dataset.query;
    $("question").value = "";
  }

  function openReports(reports, active = reports[0]?.id || "", editedRow = "") {
    clearAnswers();
    metricData=null;
    state.reports = reports;
    state.overrides = {};
    showReport(active);
    refreshMetrics(editedRow ? {doc:active,row:editedRow} : null);
    window.scrollTo(0,0);
    (reports.length ? $("stageTitle") : $("welcomeTitle")).focus({preventScroll:true});
    if (reports.length && status.persistence.enabled) {
      try { sessionStorage.setItem("recent-" + status.demo, JSON.stringify(docIds())); } catch {}
    }
    refreshShelf().catch(e => notice(e.message, true));
  }

  function renderDocuments() {
    const r = activeReport();
    $("documents").replaceChildren(...state.reports.map((report,i) => {
      const button = document.createElement("button");
      button.className = report.id === state.active ? "active" : "";
      button.dataset.doc = report.id;
      button.textContent = (i+1) + "　" + reportName(report) + (report.confirmed ? "　✓" : "");
      button.title = report.name;
      button.setAttribute("aria-pressed", String(report.id === state.active));
      button.onclick = () => { showReport(report.id); $("documents").querySelector(".active").focus({preventScroll:true}); };
      return button;
    }));
    const done = state.reports.filter(d => d.confirmed).length;
    const complete = done === state.reports.length;
    const multi=state.reports.length>2;
    $("compare").textContent=multi?"查看全部趋势":"对比两次报告";
    $("compare").dataset.ask=multi?"对比全部报告趋势":"对比两次报告";
    $("agenda").hidden=!multi;
    $("cloud").textContent=multi?"预览云端选题":"预览云端统计";
    $("documents").classList.toggle("many",state.reports.length>4);
    if (state.reports.length>4) {
      const strip=$("documents"), active=strip.querySelector(".active");
      const x=active.getBoundingClientRect().left-strip.getBoundingClientRect().left;
      if(x<0 || x+active.offsetWidth>strip.clientWidth) strip.scrollLeft+=x-(strip.clientWidth-active.offsetWidth)/2;
    }
    const review = r.rows.filter(row => row.status === "review").length;
    $("askHelp").textContent=complete?"点下面的问题，或打字问我。":"可以先查原文。确认全部报告后，再做对比和交接。";
    $("stepCount").textContent = "已确认 "+done+" / "+state.reports.length+" 份";
    const guide=$("guideAction");
    const prompt=(heading,detail,label,action)=>{
      $("stageTitle").textContent=heading;
      $("stageText").textContent=detail;
      guide.textContent=label+" →";
      guide.onclick=()=>{ if (editor.hidden && !state.busy) action(); };
    };
    const conflicts=r.metadata_conflicts || [];
    const mixed=conflicts.includes("member");
    $("editMeta").disabled=mixed;
    if (mixed) {
      prompt("原件里的成员信息有冲突","请按成员拆分原件后分别导入，暂不生成交接单。","查看原件",()=>$("source").scrollIntoView({block:"start"}));
    } else if (conflicts.length) {
      prompt("报告信息有冲突","请对照每一页的原件核实。如有多次检验，请分开导入。","核对报告信息",()=>$("editMeta").click());
    } else if (complete && metricData?.issues.length) {
      prompt("先核对报告信息",metricData.issues.join("、")+"。请逐份核对所选报告。","核对报告信息",()=>$("editMeta").click());
    } else if (complete && $("reply").querySelector("[data-print]")) {
      prompt("交接单已准备好",publicDemo?"点日期和编号看原文。交接单仅含虚构示例，可打印练习。":"点日期和编号看原文，也可以打印后带去复诊。","查看交接单",()=>{
        $("reply").focus({preventScroll:true}); $("reply").scrollIntoView({block:"start"});
      });
    } else if (complete && multi && metricData?.findings.length) {
      prompt("看看这些变化，准备复诊要问的话","点下方的发现切换指标。图中每条读数都能查到原件。","整理复诊提问",()=>$("agenda").click());
    } else if (complete) {
      prompt("都核对好了，给家人留一份交接单吧","点交接单里的日期和编号，就可以找到原文。","生成繁体交接单",()=>$("handover").click());
    } else if (r.confirmed) {
      prompt("这份已经确认","还有 "+(state.reports.length-done)+" 份要核对，确认后可以生成交接单。",multi?"核对下一份":"去核对另一份",()=>{
        showReport(state.reports.find(d=>!d.confirmed).id); $("stageTitle").focus();
      });
    } else if (!r.rows.length) {
      prompt("还没有读到项目","请查看原件，按原文填写项目、数值和单位。","手动补一行",()=>openEditor(""));
    } else if (review) {
      prompt("还有 "+review+" 项要核对","请对照图片逐行检查。看不清的地方，先留着和家人一起看。","核对第一项",()=>openEditor(r.rows.find(x=>x.status==="review").id));
    } else {
      prompt("先看原件，再核对清单","请逐行检查项目、读数和单位。发现不一致就点「修改」，全部对上后点「确认整表」。","去核对清单",()=>{
        $("checks").focus({preventScroll:true}); $("checks").scrollIntoView({block:"start"});
      });
    }
    if (publicDemo) $("askHelp").textContent="点选示例问题，或输入指标名、编号查原文。请勿填写个人信息。";
    $("saved").textContent = publicDemo ? "虚构示例 · 只读" : status.persistence.enabled ? "已保存 · 修订 " + (r.revision || 1) : "仅本次有效";
    $("readBack").disabled = !status.persistence.enabled;
    $("more").hidden = status.demo || state.reports.length >= maxReports;
    $("compare").hidden = state.reports.length < 2;
    $("confirm").disabled = r.confirmed || review > 0 || !r.rows.length || conflicts.length>0;
    $("confirm").textContent = r.confirmed ? "已确认整表" : "确认整表";
    const sample = r.rows.find(x => x.code === "B04") || r.rows.find(x => x.code);
    $("locateExample").hidden = !sample;
    if (sample) {
      $("locateExample").textContent = sample.code + " 原文在哪";
      $("locateExample").dataset.ask = "请定位" + sample.code + sample.item + "的原文";
    }
  }
  function renderSource() {
    var report = activeReport(), page = pageData(); if (!report || !page) return;
    $("method").textContent = page.method === "ocr" ? "图片识别 · 请核对" : "文字原件";
    if ($("image").getAttribute("src")!==page.image) $("image").src = page.image;
    $("counter").textContent = "第 " + page.page + " / " + report.pages.length + " 页";
    $("paper").hidden = state.textView;
    $("zoom").disabled = state.textView;
    $("image").style.display = state.textView ? "none" : "block"; $("boxes").style.display = state.textView ? "none" : "block"; $("switchView").textContent = state.textView ? "查看原页" : "查看文字行";
    if (state.textView) $("reading").textContent = page.lines.map(function (line, index) { return (index + 1) + ". " + line.text; }).join("\n");
    $("boxes").innerHTML = "";
    $("ocrResult").hidden = true;
    const showingDraft=!editor.hidden;
    const sourceRows=showingDraft ?
      [{page:state.page,line:Number(fields.line.value),item:"当前来源行"}] : report.rows;
    sourceRows.filter(row=>row.page===page.page && row.line>=0).forEach(row=>{
      const line=page.lines[row.line];
      if (!line || !line.box) return;
      const box = document.createElement("span");
      box.className = "box" + (showingDraft || row.id===state.selected ? " selected" : "");
      box.dataset.line = String(row.line);
      box.style.left = (line.box[0] * 100) + "%"; box.style.top = (line.box[1] * 100) + "%"; box.style.width = ((line.box[2] - line.box[0]) * 100) + "%"; box.style.height = ((line.box[3] - line.box[1]) * 100) + "%"; box.title = row.code || row.item; $("boxes").appendChild(box);
    });
    $("returnRow").hidden = !state.selected && editor.hidden;
    $("returnRow").textContent = !editor.hidden ? "继续填写这一行" :
      state.metricOrigin?.isConnected ? "回到这项指标" : "回到刚才那一行";
    const selected = report.rows.find(row=>row.id === state.selected && row.page===page.page);
    if (!state.textView) {
      $("reading").textContent = showingDraft ? $("raw").textContent :
        selected ? (selected.code || selected.item) + " · " + (selected.raw || "待补录") + " · " + selected.reason : "";
      if (showingDraft) {
        const centerDraft=()=>{
          const box=$("boxes").querySelector(".selected");
          if(!box || editor.hidden) return;
          const paper=$("paper"), area=paper.getBoundingClientRect(), rect=box.getBoundingClientRect();
          paper.scrollTop+=rect.top-area.top-(paper.clientHeight-rect.height)/2;
          paper.scrollLeft+=rect.left-area.left-(paper.clientWidth-rect.width)/2;
        };
        if ($("image").complete) requestAnimationFrame(centerDraft);
        else $("image").addEventListener("load",centerDraft,{once:true});
      }
    }
    $("prev").disabled = !editor.hidden || page.page <= 1; $("next").disabled = !editor.hidden || page.page >= report.pages.length;
  }
  function rowHtml(row) {
    var value = row.status === "missing" ? "原表未列" : row.value ? row.value + " " + row.unit : "待核"; var label = row.status === "verified" ? "有读数" : row.status === "missing" ? "原表未列" : "需要回查";
    return "<article class='row " + (row.id === state.selected ? "selected" : "") + "'><span class='status " + row.status + "'>" + label + "</span><div class='row-main'><strong>" + esc(row.code || row.item || "未编号") + "　" + esc(row.item) + "</strong><small>" + esc(row.time || "未标时点") + " · 第 " + row.page + " 页 · " + esc(row.reason || "") + "</small></div><div><div class='row-value'>" + esc(value) + "</div><div class='row-actions'><button data-view='" + esc(row.id) + "'>查看原文</button><button data-edit='" + esc(row.id) + "'>" + (row.status === "verified" ? "修改" : "核对") + "</button></div></div></article>";
  }
  function renderRows() {
    var report = activeReport(); if (!report) return;
    var count = {all:report.rows.length,verified:report.rows.filter(function (r) { return r.status === "verified"; }).length,missing:report.rows.filter(function (r) { return r.status === "missing"; }).length,review:report.rows.filter(function (r) { return r.status === "review"; }).length};
    $("count").textContent = count.verified + " 项有读数 · " + count.review + " 项待核对";
    $("filters").innerHTML = [["all","全部"],["verified","有读数"],["missing","原表未列"],["review","需要回查"]].map(function (pair) { return "<button class='" + (state.filter === pair[0] ? "active" : "") + "' data-filter='" + pair[0] + "'>" + pair[1] + " " + count[pair[0]] + "</button>"; }).join("");
    $("filters").querySelectorAll("[data-filter]").forEach(button=>{
      button.setAttribute("aria-pressed",String(state.filter===button.dataset.filter));
      button.onclick=()=>{
        state.filter=button.dataset.filter;
        renderRows();
        $("filters").querySelector(".active").focus({preventScroll:true});
      };
    });
    $("warnings").innerHTML = report.warnings.map(function (warning) { return "<div class='warning'>" + esc(warning) + "</div>"; }).join("");
    var rows = state.filter === "all" ? report.rows : report.rows.filter(function (row) { return row.status === state.filter; });
    $("list").className = "rows"; $("list").innerHTML = rows.length ? rows.map(rowHtml).join("") : "<div class='empty'>没有符合这个筛选条件的记录。</div>";
    $("list").querySelectorAll("[data-view]").forEach(function (button) { button.onclick = function () { var row = report.rows.find(function (item) { return item.id === button.dataset.view; }); if (row) { state.returnFilter=state.filter; showReport(report.id, row.id); } }; });
    $("list").querySelectorAll("[data-edit]").forEach(function (button) { button.onclick = function () { openEditor(button.dataset.edit); }; });
    $("nextStep").textContent = count.review ? "请逐项点击「核对」并查看原图。全部核对完才可确认整表。" : !report.rows.length ? "未发现候选行，请对照原件手动补行。" : report.confirmed ? "这份报告已完成整表确认。" : "确认未漏行后，点击「确认整表」。";
  }
  function render() { renderDocuments(); renderSource(); renderRows(); }
  function setEditing(flag) {
    editor.hidden = !flag;
    $("overview").hidden = flag;
    $("returnRow").hidden = flag ? false : !state.selected;
    for (const id of ["guideAction","metrics","welcome","documents","home","more","remove","shelf","append","confirm","readBack","askForm","reply"]) {
      $(id).inert = flag;
    }
  }
  function changeLine() {
    const source = pageData().lines[Number(fields.line.value)];
    $("raw").textContent = source?.text || "页面级补录，请逐字对照原图。";
    fields.checked.checked = false;
    state.textView=false;
    renderSource();
  }
  function changePage(line=-1) {
    state.page = Number(fields.page.value);
    fields.line.replaceChildren(new Option("页面级人工补录","-1"),
      ...pageData().lines.map((l,i) => new Option((i+1)+" · "+l.text.slice(0,60),String(i))));
    fields.line.value = String(line);
    changeLine();
  }
  function toggleMissing() {
    for (const key of ["value","unit"]) {
      fields[key].disabled = fields.status.value === "missing";
      fields[key].required = !fields[key].disabled;
    }
  }
  function openEditor(id) {
    const r = activeReport(), row = r.rows.find(x => x.id === id);
    state.selected = id;
    state.metricOrigin=null;
    editor.reset();
    editor.dataset.row = id;
    editor.dataset.report = r.id;
    editor.dataset.version = String(r.revision ?? 0);
    $("editLabel").textContent = row ? "核对 " + (row.code || row.item) : "手动补行";
    fields.page.replaceChildren(...r.pages.map(p => new Option("第 "+p.page+" 页", String(p.page))));
    fields.page.value = String(row?.page || state.page);
    for (const key of ["code","time","item","value","unit"]) fields[key].value = row?.[key] || "";
    fields.status.value = row?.status === "missing" ? "missing" : "verified";
    $("editNote").textContent = row?.reason || "请先查看原件，再确认本行。";
    $("formError").hidden = true;
    setEditing(true);
    changePage(row?.line ?? -1);
    toggleMissing();
    fields.item.focus({preventScroll:true});
    $("checks").scrollIntoView({block:"start"});
  }
  editor.oninput = e => { if (e.target !== fields.checked) fields.checked.checked = false; };
  fields.page.onchange = () => changePage();
  fields.line.onchange = changeLine;
  editor.onchange = toggleMissing;
  editor.onsubmit = async e => {
    e.preventDefault();
    if (state.busy) return;
    const r = activeReport();
    state.busy = true;
    editor.querySelector("button[type=submit]").disabled = true;
    try {
      if (r.id !== editor.dataset.report || String(r.revision ?? 0) !== editor.dataset.version)
        throw new Error("报告已变化。请保留当前输入并重新核对。");
      const updated = await post("review", {...Object.fromEntries(new FormData(editor)), doc:r.id,
        revision:r.revision ?? 0, row:editor.dataset.row, checked:fields.checked.checked});
      const edited=editor.dataset.row || updated.rows.at(-1).id;
      setEditing(false);
      openReports(state.reports.map(x => x.id===r.id ? updated : x),r.id,edited);
      notice("已更新记录。请核对整表后重新确认。");
    } catch (e) {
      $("formError").hidden = false;
      $("formError").textContent = e.message;
    } finally { state.busy = false; editor.querySelector("button[type=submit]").disabled = false; }
  };
  $("cancel").onclick = async () => {
    if (!state.busy && await decide("放弃本行修改？","返回后，这次填写的内容不会保存。","放弃修改")) {
      setEditing(false); render();
      const row=[...$("list").querySelectorAll("[data-edit]")].find(b=>b.dataset.edit===state.selected);
      (row || $("append")).focus();
    }
  };
  window.onbeforeunload = e => { if (!editor.hidden) { e.preventDefault(); e.returnValue = ""; } };
  $("look").onclick = () => {
    $("returnRow").focus({preventScroll:true});
    $("source").scrollIntoView({block:"start"});
  };
  $("returnRow").onclick = () => {
    if (!editor.hidden) {
      fields.item.focus({preventScroll:true});
      editor.scrollIntoView({block:"start"});
      return;
    }
    if (state.metricOrigin?.isConnected) {
      state.metricOrigin.focus({preventScroll:true});
      state.metricOrigin.scrollIntoView({block:"center",inline:"nearest"});
      return;
    }
    const target=[...$("list").querySelectorAll("[data-view]")].find(b=>b.dataset.view===state.selected);
    (target || $("checks")).focus({preventScroll:true});
    (target || $("checks")).scrollIntoView({block:"center"});
  };
  editor.onkeydown = e => {
    if (e.key==="Escape" && !state.busy) { e.preventDefault(); $("cancel").click(); }
  };
  $("append").onclick = () => openEditor("");
  $("home").onclick = () => { if(!state.busy) { openReports([]); notice(""); } };
  $("confirm").onclick = () => perform(async () => {
    const r = activeReport();
    const updated = await post("confirm", {doc:r.id,revision:r.revision ?? 0});
    const all = state.reports.map(x => x.id===r.id ? updated : x);
    const next = all.find(x => !x.confirmed);
    openReports(all,next?.id || r.id);
    if (next) notice(all.length>2?"上一份已确认。请核对当前原件，还剩 "+all.filter(r=>!r.confirmed).length+" 份。":"已确认上一份。请继续核对第二份原件。");
  });
  $("remove").onclick = async () => {
    const r = activeReport();
    if (!state.busy && await decide("删除「"+r.name+"」？","将从本机档案中删除这份报告及核验记录，无法撤销。导入前的原文件不受影响。","删除档案")) {
      perform(async () => {
        await post("remove", {doc:r.id,revision:r.revision ?? 0});
        openReports(state.reports.filter(x => x.id !== r.id));
        notice("已删除所选档案。");
      });
    }
  };
  $("prev").onclick = () => { state.page--; state.selected=""; render(); };
  $("next").onclick = () => { state.page++; state.selected=""; render(); };
  $("switchView").onclick = () => { state.textView=!state.textView; renderSource(); };
  $("zoom").onclick = () => {
    const zoom = $("paper").classList.toggle("zoomed");
    $("zoom").textContent = zoom ? "缩小原件" : "放大原件";
    $("zoom").setAttribute("aria-pressed", String(zoom));
  };
  $("reread").onclick = () => perform(async () => {
    const r=activeReport(), page=state.page;
    const result = await post("reread",{doc:r.id,page});
    if (activeReport()?.id !== r.id || page !== state.page) return;
    $("ocrResult").querySelector("ol").replaceChildren(...result.lines.map(l => {
      const li=document.createElement("li"); li.textContent=l.text; return li;
    }));
    $("ocrResult").hidden = false;
    $("ocrResult").open = true;
    notice("下方为重新识别的文字，原有核验和定位未变。");
  }, "正在本机重新识别…");

  function upload(files) {
    if (!status || status.demo || !editor.hidden || !files.length || state.busy) return;
    if (files.length + state.reports.length > maxReports) return notice("一次最多打开 "+maxReports+" 份，可从本机档案重新选择。",true);
    perform(async () => {
      const save = status.persistence.enabled;
      if (!await decide(save ? "导入并保存到本机？" : "暂时打开报告？",
        save ? "原件与修改会用当前 Windows 账户加密保存，同账户使用者可以查看。请保留自己的原件。" :
        "本机存储不可用，关闭服务后将丢失记录。",save?"导入并保存":"暂时打开")) return;
      const errors = [], imported=[];
      for (const file of files) {
        try {
          if (file.size>24*1024*1024) throw new Error("超过 24 MiB");
          notice("读取 "+file.name+"…");
          const report = await request("/api/read",{method:"POST",headers:{
            "Content-Type":"application/octet-stream","X-Save-Local":save?"1":"0",
            "X-Filename":encodeURIComponent(file.name)},body:file});
          imported.push(report);
        } catch(e) { errors.push(file.name+" · "+e.message); }
      }
      if (imported.length) openReports([...state.reports,...imported],imported.at(-1).id);
      notice(errors.join(" / ") || "导入完成，请对照原件核验。",!!errors.length);
    });
  }
  if (!publicDemo) {
    $("files").onchange = e => { upload([...e.target.files]); e.target.value=""; };
    document.querySelectorAll("[data-upload]").forEach(b => b.onclick = () => $("files").click());
  }
  window.ondragover = e => e.preventDefault();
  window.ondrop = e => { e.preventDefault(); if (!document.querySelector("dialog[open]")) upload([...e.dataTransfer.files]); };
  document.querySelectorAll("[data-sample]").forEach(button => button.onclick = () => perform(async () => {
    if (!editor.hidden || !status) return;
    const result = await post("sample",{name:button.dataset.sample});
    selectedKey=button.dataset.sample==="pair"?homeKey:"";
    openReports(result.reports || [result]);
    notice("");
  },"正在本机读取样本…"));

  async function refreshShelf() {
    if (!status?.persistence.enabled) return;
    historyRows = (await request("/api/archive")).reports;
    $("shelf").disabled=false;
    $("shelf").textContent="本机档案 · "+historyRows.length;
    $("resume").hidden = !status.demo || !historyRows.length;
  }
  async function reopen(docs) {
    const result = await post("reopen",{docs});
    if (!result.verified) throw new Error("无法校验本机原件。");
    if (result.reports.length >= 2 && result.reports.every(r => r.metadata?.date)) {
      result.reports.sort((a,b) => a.metadata.date.localeCompare(b.metadata.date));
    }
    openReports(result.reports);
    notice("已从磁盘回读 "+docs.length+" 份报告。原件校验通过，核验记录已恢复。");
  }
  $("readBack").onclick = () => perform(() => reopen(docIds()),"正在回读原件…");
  $("resume").onclick = () => $("shelf").click();
  $("shelf").onclick = () => perform(async () => {
    await refreshShelf();
    let recent=[];
    try { recent=JSON.parse(sessionStorage.getItem("recent-"+status.demo) || "[]"); } catch {}
    const latestRun = historyRows[0]?.sample_run;
    if (status.demo && latestRun && !historyRows.some(r => recent.includes(r.id))) {
      recent = historyRows.filter(r => r.sample_run === latestRun).map(r => r.id);
    }
    const list=$("archiveList");
    const selection = () => [...list.querySelectorAll("input:checked")].map(x => x.value);
    const update = () => {
      const count=selection().length;
      $("archiveCount").textContent="已选 "+count+" / "+maxReports+" 份";
      $("clearSelection").disabled=count===0;
      $("openSelected").disabled=!count || count>maxReports;
      list.querySelectorAll("input").forEach(box=>box.disabled=!box.checked && count>=maxReports);
    };
    $("clearSelection").onclick=()=>{ for(const box of list.querySelectorAll("input")) box.checked=false; update(); };
    list.replaceChildren(...historyRows.map(r => {
      const label=document.createElement("label"), box=document.createElement("input"), t=document.createElement("span");
      box.type="checkbox"; box.value=r.id; box.onchange=update;
      box.checked=recent.includes(r.id);
      const when = r.updated_at ? new Date(r.updated_at).toLocaleString("zh-CN") : "";
      const sampleTitles = {"year1.pdf":"四年随访 · 2023","year2.pdf":"四年随访 · 2024","year3.pdf":"四年随访 · 2025","year4.pdf":"四年随访 · 2026","visit1.pdf":"首次检验 · 9 月 3 日","visit2.pdf":"复诊检验 · 12 月 3 日","followup.pdf":"公开随访样本","scan.png":"扫描演练"};
      const name = status.demo && sampleTitles[r.name] ? sampleTitles[r.name]+" · "+r.name : r.name;
      t.innerHTML="<b>"+esc(name)+"</b><small>"+esc(when)+" · "+(r.confirmed?"已确认":"草稿")+" · 修订 "+(r.revision||1)+"</small>";
      label.append(box,t); return label;
    }));
    if (!historyRows.length) list.textContent="还没有保存的报告。";
    update();
    $("archiveError").textContent="";
    $("library").showModal();
    $("closeShelf").onclick = () => $("library").close();
    $("openSelected").onclick = async () => {
      $("openSelected").disabled = true;
      try { await reopen(selection()); $("library").close(); }
      catch (e) { $("archiveError").textContent=e.message; }
      finally { update(); }
    };
  });

  function ask(question,metric) {
    if (!question.trim()) return;
    perform(async () => {
      $("reply").hidden=false;
      $("reply").dataset.metric=metric||"";
      $("reply").dataset.query=question;
      $("reply").textContent="正在从所选原件查找依据…";
      renderDocuments();
      let result;
      try { result=await post("ask",{docs:docIds(),revisions:revisions(),question,metric}); }
      catch(e) {
        if (!publicDemo) { $("reply").hidden=true; throw e; }
        $("reply").textContent=e.message;
        $("reply").scrollIntoView({block:"nearest"});
        return;
      }
      const answer=document.createElement("div");
      answer.className = "answer";
      const sampleLabel=publicDemo && result.action==="handover" ? "虛構示例 · 僅供演練，並非個人檢驗結果\n" : "";
      answer.textContent=sampleLabel+result.answer;
      const trace=document.createElement("div");
      trace.className="trace";
      trace.textContent=(publicDemo?"虚构示例 · ":result.mode==="local"?"Qwen3-4B · ":"本机规则 · ")+
        result.trace.map(x=>x.label).join(" → ");
      const refs=document.createElement("div");
      refs.className="refs";
      for (const ref of result.sources) {
        const button=document.createElement("button");
        button.className="source-ref";
        button.dataset.sourceDoc=ref.doc;
        button.dataset.sourceRow=ref.row;
        const r=state.reports.find(x=>x.id===ref.doc);
        const row=r?.rows.find(x=>x.id===ref.row);
        button.textContent=(r?.metadata?.date || r?.name)+" · "+(row?.code || row?.item)+" ↗";
        button.title=ref.label;
        button.onclick=()=>{
          if ((r?.revision??0) !== ref.revision) return notice("报告已更新，请重新查询。",true);
          state.returnFilter=null;
          showReport(ref.doc,ref.row);
        };
        refs.append(button);
      }
      $("reply").replaceChildren(answer,refs,trace);
      if (result.action==="handover" && result.sources.length && state.reports.every(r=>r.confirmed)) {
        const print=document.createElement("button");
        print.className="link";
        print.dataset.print="true";
        print.textContent=publicDemo?"打印示例交接单":"打印交接单";
        print.onclick=()=>window.print();
        $("reply").append(print);
        renderDocuments();
      }
      $("reply").focus({preventScroll:true});
      $("reply").scrollIntoView({block:"nearest"});
    });
  }
  $("question").oninput=()=>{ delete $("reply").dataset.query; };
  $("askForm").onsubmit=e=>{
    e.preventDefault();
    const question=$("question").value, last=$("reply").dataset;
    const metric=last.query===question && last.metric===selectedKey ? last.metric : undefined;
    ask(question,metric||undefined);
  };
  document.querySelectorAll("[data-ask]").forEach(b=>b.onclick=()=>{
    $("question").value=b.dataset.ask; ask(b.dataset.ask);
  });

  $("cloud").onclick=()=>perform(async()=>{
    if (busyCloud) return;
    const docs=docIds(), key=versions(), generation=metricGeneration;
    const p=await post("cloud/preview",{docs,revisions:revisions()});
    const label=p.network_enabled?p.destination+" · "+p.model:"云端已关闭 · 仅在本机预览";
    const multi=docs.length>2;
    const canSend=!publicDemo && p.network_enabled && (!multi || p.signals.length>0);
    $("cloudTitle").textContent=multi?"请云端帮忙安排复诊提问":"给下位陪诊人写两句提醒";
    $("destination").textContent=label;
    $("signalPreview").hidden=!multi;
    if (multi) {
      const categories={rise:"上升",fall:"下降",turn:"转折",stable:"持平",missing:"缺项",unit:"单位问题",review:"需核对"};
      $("signalPreview").textContent=p.signals.length?
        "本机提取了 "+p.signals.length+" 条变化类别（最多 12 条）　"+p.signals.map(s=>categories[s]).join("、")+
        "。云端只选提问顺序和角度。指标名称、日期、数值和出处留在本机。":
        "请先确认全部报告并核对信息。本次不能发送。";
    }
    $("packets").replaceChildren(...p.reports.map((packet,i)=>{
      const x=packet.status_counts, line=document.createElement("div");
      line.textContent="报告 "+(i+1)+"　"+packet.page_count+" 页，"+packet.ocr_page_count+" 页 OCR　"+
        (packet.confirmed?"已确认整表":"尚未确认整表")+"\n"+x.verified+" 项有读数，"+x.missing+" 项未列，"+x.review+" 项待核对";
      return line;
    }));
    $("payload").textContent=JSON.stringify(multi?{reports:p.reports,signals:p.signals}:p.reports,null,2);
    $("policy").textContent=p.policy+(p.network_enabled?
      " 本次请求使用已配置的账户及其额度。云端文字只作陪诊提醒，不会修改报告。":
      " 请在比赛模式中使用已登录的 Codex，或配置兼容接口。");
    if (publicDemo) {
      $("cloudTitle").textContent="云端协作会看到什么？";
      $("destination").textContent="只预览，不发送";
      $("policy").textContent="这里展示个人版经你同意后才会发送的字段。公网演示没有连接云端模型，关闭预览即可继续查看原件。";
      $("cancelCloud").textContent="关闭预览";
    }
    $("sendCloud").hidden=!canSend;
    $("cloudDialog").showModal();
    $("cancelCloud").onclick=()=>$("cloudDialog").close();
    $("sendCloud").onclick=async()=>{
      if (busyCloud || !canSend || key!==versions() || generation!==metricGeneration) return;
      $("cloudDialog").close();
      busyCloud=true; $("cloud").disabled=true;
      const box=$("cloudReply");
      box.hidden=false;
      box.textContent="已提交统计，正在等待云端回复。你可以继续查看原件。";
      try {
        const result=await post("cloud/enhance",{docs,consent:true,preview_id:p.preview_id});
        if(key===versions() && generation===metricGeneration){
          box.hidden=false;
          if (multi && result.plan?.length) {
            box.textContent="云端选题 · "+result.model+"　问题和出处由本机核对";
            for(const q of result.plan){
              const b=document.createElement("button");
              b.type="button";
              b.dataset.planKey=q.key;
              b.textContent=q.question+"　查看 "+q.sources.length+" 条记录 ↗";
              b.onclick=()=>{
                if (state.busy || !editor.hidden || generation!==metricGeneration) return;
                selectMetric(q.key);
                $("metricPicker").focus({preventScroll:true});
                $("metrics").scrollIntoView({block:"start"});
              };
              box.append(b);
            }
            return;
          }
          box.textContent=result.will_send && result.answer?
            "云端陪诊提醒 · "+result.model+"\n"+result.answer : result.result;
        }
      } catch(e) {
        if (key===versions() && generation===metricGeneration) {
          box.hidden=false;
          box.textContent=e.message+(multi?" 仍可点「复诊该问什么」查看本机提问。":" 本机记录未变，可重新预览后再试。");
        }
      } finally {busyCloud=false; $("cloud").disabled=false;}
    };
  });

  async function checkStatus() {
    clearTimeout(timer);
    try {
      status=await request("/api/status");
      if(status.app_id!=="healthwiki-stage-v3") {
        $("modelState").textContent="旧版服务";
        $("lessonStatus").textContent="这个地址仍是上一版，请重新双击启动脚本，使用自动打开的新地址。";
        notice("当前地址没有多份趋势功能。请双击新版「比赛演示」或个人版启动脚本。",true);
        return;
      }
      const {runtime,persistence,demo}=status;
      $("modelState").textContent=status.state==="error"?"模型未就绪":status.message;
      $("modelName").textContent=status.model+(runtime.network_enabled?" · 云端按次授权":" · 仅本机");
      $("modelInfo").textContent=(status.state==="error"?status.message+" ":"")+runtime.privacy;
      $("modelChip").querySelector(".presence").className="presence "+status.state;
      $("assistantMode").textContent=status.state==="ready"?"本机模型已就绪":status.state==="starting"?"本地模型准备中":"本机规则可用";
      $("space").textContent=demo?"比赛演示":"个人空间";
      document.body.classList.toggle("demo",demo);
      $("footerStorage").textContent=persistence.enabled?"已启用 Windows 账户加密 · "+persistence.database:"当前仅在内存中处理";
      $("storageWarning").hidden=persistence.enabled;
      $("storageWarning").textContent="本机档案不可用，记录仅在本次服务中保留。";
      $("localHint").textContent = !persistence.enabled?"只在本次使用，关闭服务后不保留报告。":
        demo?"首页练习不存档。打开样本后，只存入本机演练库。":"导入前会先询问你。报告保存在本机。";
      if (publicDemo) {
        $("space").textContent="公网演示";
        $("storageWarning").hidden=true;
        $("footerStorage").textContent="虚构样本 · 仅供演示";
        $("localHint").textContent="两组报告均为虚构示例。这里不接收个人文件，也不会向模型发送内容。";
        $("assistantMode").textContent="示例问答";
        $("question").placeholder="例如，血清铁的原文在哪？";
        $("question").setAttribute("aria-label","查询虚构报告中的项目或编号");
      } else if(demo) $("shelf").title="查看演练库";
      await Promise.all([refreshShelf(),loadLesson()]);
      if(status.state==="starting") timer=setTimeout(checkStatus,1600);
      if ($("notice").dataset.offline==="true") { notice(""); delete $("notice").dataset.offline; }
      document.body.classList.add("ready");
    } catch (e) {
      if (publicDemo) {
        $("modelState").textContent="演示加载中断";
        $("modelInfo").textContent="刷新页面以重新加载虚构示例。";
        $("retry").onclick=()=>location.reload();
        notice("示例加载不完整，请刷新页面后重试。",true);
        return;
      }
      $("modelState").textContent="本机服务未连接";
      $("notice").dataset.offline="true";
      notice("暂时连不上本机服务。请双击启动脚本后重试。",true);
      $("modelInfo").textContent="请重新双击启动脚本，使用自动打开的地址。";
      $("assistantMode").textContent="等待本机服务";
      $("modelChip").querySelector(".presence").className="presence error";
    }
  }
  $("retry").onclick=checkStatus;
  $("modelChip").onclick=()=>{
    $("modelPanel").hidden=!$("modelPanel").hidden;
    $("modelChip").setAttribute("aria-expanded",String(!$("modelPanel").hidden));
  };
  document.addEventListener("keydown", e=>{
    if(e.key==="Escape" && !$("modelPanel").hidden) $("modelChip").click();
  });
  document.addEventListener("click", e=>{
    if(!e.target.closest(".model-indicator") && !$("modelPanel").hidden) $("modelChip").click();
  });
  checkStatus();
}());
