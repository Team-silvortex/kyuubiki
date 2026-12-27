export function workbenchVisit(invoke, Channel = window.__TAURI__?.core?.Channel) {
  const id = crypto.randomUUID().replaceAll("-", "");
  let opening, closed=false, queue=Promise.resolve(), pending, complete, fail, live=false;
  function close() {
    if (closed) return;
    closed=true;
    live=false;
    pending?.reject(Error("study:lost"));
    pending=undefined;
    complete?.(false);
    void opening?.then(()=>invoke("close_study_visit",{id})).catch(()=>{});
  }
  function lost() {
    if (closed) return;
    close();
    fail?.();
  }
  function send(data) {
    queue=queue.then(()=>{
      if (closed) throw Error("study:closed");
      return invoke("write_study_window",{id,data});
    });
    void queue.catch(lost);
    return queue;
  }
  function open({protocol,language,ready,receive,disconnect}) {
    if (closed || opening || !Channel) throw Error("study:unavailable");
    fail=disconnect;
    const events=new Channel();
    events.onmessage=message=>{
      if (closed) return;
      if (message?.type==="ready" && !live && message.protocol===protocol) {
        live=true;
        try {ready(message.capabilities);} catch {lost();}
        return;
      }
      if (!live || message?.type==="leave") return lost();
      if (message.type==="ack" && complete) return complete(message.phase==="done");
      if (message.type==="result" && pending && message.session===pending.session && message.epoch===pending.epoch) {
        const {resolve,reject}=pending;
        pending=undefined;
        if (message.issue==="admission") resolve(null);
        else if (!message.issue && (message.value===null || typeof message.value==="string"))
          resolve(message.value);
        else reject(Error("lese:transport"));
        return;
      }
      if (message.type!=="event" || !message.data || message.data.type==="reply") return lost();
      // Manual control is the editor's terminal receipt. Its pipe may already
      // be closed: a second "settled" write would turn takeover into an error.
      if (message.data.type === "manual") close();
      receive(message.data);
    };
    opening=invoke("open_study_window",{id,events});
    void opening.then(()=>{
      if (!closed) return send({type:"open",protocol,language});
    }).catch(lost);
  }
  async function settle(data) {
    if (!live || closed) {close();return false;}
    if (data.phase!=="done") {
      try {await send(data);} finally {close();}
      return false;
    }
    return new Promise(resolve=>{
      const timeout=setTimeout(()=>complete(false),5000);
      complete=ok=>{
        complete=undefined;
        clearTimeout(timeout);
        close();
        resolve(ok);
      };
      void send(data);
    });
  }
  // The Hub authors and checks decisions. Workbench owns its own VM and
  // effect registry; no per-widget remote commands cross this boundary.
  async function run(scope,source,control) {
    if (scope?.window!=="workbench" || !live || pending || closed || complete) throw Error("lese:scope");
    let timer;
    try {
      return await new Promise((resolve,reject)=>{
        pending={session:scope.session,epoch:scope.epoch,resolve,reject};
        timer=setTimeout(lost,18_000);
        void send({type:"program",scope,source,...(control!==undefined && {control})});
      });
    } finally { clearTimeout(timer); }
  }
  async function invokeStudy(command,payload) {
    const result=await invoke(command,payload);
    if (command==="inspect_study_pool" && live && !closed) await send({type:"focus"});
    return result;
  }
  return {open,send,settle,run,invokeStudy,focus:async()=>{if(live && !closed) await send({type:"focus"});}};
}
