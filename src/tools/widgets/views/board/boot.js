/*@ Board boot JS — render both skeletons first, then run the host handshake (IIFE fragment). @*/
  /* ================= boot: both skeletons first, then handshake ================= */
  renderShelfSkeleton();
  renderFlowSkeleton();
  setState("loading");
  setVariant(S.variant); // sync aria-pressed + dataset for the initial variant
  rpcRequest("ui/initialize", {
    protocolVersion: "2026-01-26",
    appCapabilities: { availableDisplayModes: ["inline"] },
    // appInfo (not the client-info field name) — the host zod-validates this shape (spike #21)
    appInfo: { name: "calibre-cover-board", version: "__VERSION__" }
  }).then(function (r) {
    // Hosts that declare capabilities but omit ui/message → hide the msg layer up front.
    var caps = r && r.hostCapabilities;
    if (caps && !caps.message) noMsg();
    applyHostContext(r && r.hostContext);
    rpcNotify("ui/notifications/initialized", {});
    ready = true;
    afterReady.splice(0).forEach(function (fn) { fn(); });
    // No cache to poll (ADR-0012): without a tool-result there is no handle, so the board waits for it.
  }).catch(function () { setState("error"); });
