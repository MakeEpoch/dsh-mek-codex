export const DESK_CSS = `
.cp-root {
  --cp-side:light-dark(#f6f7fa,#191c23);
  --cp-bg:light-dark(#fff,#13161c);
  --cp-fg:light-dark(#202534,#e4e8f1);
  --cp-muted:light-dark(#677083,#a1abbe);
  --cp-line:light-dark(#e3e6ec,#303641);
  --cp-soft:light-dark(#f2f4f8,#222732);
  --cp-hover:light-dark(#e9edf4,#2b3342);
  --cp-accent:light-dark(#4054c8,#abbaff);
  --cp-tint:light-dark(#e6ebff,#273256);
  --cp-green:light-dark(#157359,#71d8b6);
  --cp-warn:light-dark(#a35014,#ffb87b);
}
.cp-root :is(button,summary,input,select):focus-visible{outline-color:var(--cp-accent);outline-offset:1px}
.cp-root .cp-btn.primary,.cp-root .cp-send:enabled{background:#4256cb;color:white}
.cp-root :is(.cp-btn.primary,.cp-send):enabled:hover{background:#3547b9}
.cp-root .cp-send[aria-label=中断]{background:#b13641}
.cp-root .cp-link{text-decoration:none;color:var(--cp-accent);font-size:12px!important}
.cp-root .cp-link:hover{text-decoration:underline}
.cp-side{flex-basis:clamp(268px,22vw,320px);padding:0 10px 8px}
.cp-sidebar-top{padding:0 3px;flex:none}
.cp-root .cp-brand,.cp-root .cp-spaces,.cp-root .cp-handoff,.cp-root .cp-clear{
  display:flex;align-items:center;gap:8px;background:none;padding:6px;border-radius:7px;font-size:13px
}
.cp-brand svg,.cp-agent-mark{color:var(--cp-accent);background:var(--cp-tint);border-radius:7px}
.cp-brand svg{background:#4256cb;color:white;padding:3px;width:25px;height:25px;stroke-width:2.2}
.cp-sidebar-top strong{font-size:15px}
.cp-side-tools{display:flex;align-items:center;position:relative;padding:0;margin:0 4px}
.cp-side-tools svg{position:absolute;left:10px;color:var(--cp-muted)}
.cp-side-tools .cp-search{padding:6px 8px 6px 32px}
.cp-search:focus,.cp-select:focus{border-color:var(--cp-accent)}
.cp-views{display:flex;gap:3px;margin:10px 4px;padding:3px;border-radius:9px;background:var(--cp-hover)}
.cp-views button{flex:1;font-size:12px;background:none;border-radius:6px;padding:4px 0;color:var(--cp-muted);white-space:nowrap}
.cp-views button:hover{color:var(--cp-fg)}
.cp-views button[aria-pressed=true]{background:var(--cp-bg);color:var(--cp-fg);box-shadow:0 1px 3px #131b3714;font-weight:600}
.cp-views small{margin-left:5px;color:var(--cp-accent);font-weight:600}
.cp-root .cp-clear{margin:0 5px 6px;justify-content:space-between;background:var(--cp-tint);color:var(--cp-accent)}
.cp-clear span,.cp-task-info>*{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.cp-root .cp-spaces{padding:8px 10px;margin:4px 0}
.cp-root :is(.cp-brand,.cp-spaces,.cp-handoff):hover{background:var(--cp-hover)}
.cp-sidebar-footer{padding:8px 9px 0;gap:9px}
.cp-root .cp-nav-section-toggle{font-size:12px}
.cp-root .cp-group{font-weight:600}
.cp-group-row.current-project .cp-group-folder{color:var(--cp-accent)}
.cp-thread-info{display:grid;flex:1;min-width:0;gap:1px}
.cp-thread-meta{display:flex;gap:5px;align-items:center;color:var(--cp-muted);font-size:11px;line-height:16px;white-space:nowrap;overflow:hidden}
.cp-thread-meta:after,.cp-thread-engine:before{content:attr(data-label)}
.cp-thread-engine{flex:none;max-width:60%;overflow:hidden;text-overflow:ellipsis;padding:0 5px;border-radius:5px;line-height:15px;font-weight:550;color:var(--cp-account-fg,var(--cp-muted));background:var(--cp-account-bg,var(--cp-soft))}
.cp-thread.selected{background:var(--cp-tint)}
.cp-thread.selected .cp-thread-title{color:var(--cp-accent);font-weight:600}
.cp-thread:has(.cp-unread-dot) .cp-thread-title{font-weight:650}
.cp-thread[data-state=运行中] .cp-thread-meta,.cp-state[data-state=运行中]{color:var(--cp-green)}
.cp-thread:is([data-state=失败],[data-state=待核实],[data-state=待审批]) .cp-thread-meta{color:var(--cp-warn)}
.cp-spinner{border-top-color:var(--cp-green);border-right-color:var(--cp-green)}
.cp-desk{overflow:auto;flex:1}
.cp-desk>div{max-width:730px;margin:clamp(28px,7vh,88px) auto;padding:0 28px}
.cp-desk h1{font-weight:650;font-size:25px;letter-spacing:-.6px;margin:0 0 18px}
.cp-desk h2{font-size:13px;color:var(--cp-muted);font-weight:500;margin:30px 0 6px;padding:0 2px}
.cp-root .cp-task{width:100%;display:flex;align-items:center;gap:14px;background:none;text-align:left;padding:12px 10px;border-bottom:1px solid var(--cp-line)}
.cp-root .cp-task:hover{background:var(--cp-soft);border-radius:9px}
.cp-task-info{display:grid;gap:2px;min-width:0;flex:1}
.cp-task strong{font-weight:550}
.cp-task :is(small,time),.cp-task>svg{color:var(--cp-muted);font-size:12px}
.cp-agent-mark{display:grid;place-items:center;width:32px;height:32px}
.cp-agent-mark[data-agent=claude]{background:light-dark(#ffefe5,#422e25);color:light-dark(#ae5524,#ffb78e)}
.cp-state{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;color:var(--cp-warn);font-size:12px}
.cp-state:before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor}
.cp-state[data-state=未读]{color:var(--cp-accent)}
.cp-state[data-state=只读]{color:var(--cp-muted)}
.cp-chat-heading{display:grid;gap:1px;line-height:1.45}
.cp-chat-heading h2{font-size:14px;font-weight:600}
.cp-chat-heading>span{display:block;max-width:100%;font-size:12px}
.cp-root .cp-handoff{padding:4px 9px;gap:5px;background:var(--cp-soft);font-size:12px;white-space:nowrap}
.cp-chat-header{gap:8px}
.cp-preview{container-type:inline-size}
.cp-message-user{background:var(--cp-tint);border-radius:14px 14px 4px 14px}
.cp-markdown a{color:var(--cp-accent);text-decoration-color:currentColor}
.cp-turn{line-height:1.8;font-size:15px}
.cp-execution-group>summary,.cp-tool-standalone>summary{width:fit-content;max-width:100%;background:var(--cp-soft);border-radius:7px;padding:5px 10px}
.cp-composer{border-radius:16px;box-shadow:0 3px 16px #1724440c;border-color:light-dark(#cfd5df,#404754)}
.cp-composer:focus-within{border-color:var(--cp-accent);box-shadow:0 0 0 3px var(--cp-tint)}
.cp-composer textarea{field-sizing:content;min-height:60px}
.cp-composer-hint{display:flex;align-items:center;gap:12px;justify-content:center;min-height:20px}
.cp-root .cp-create{width:470px;padding:22px}
.cp-dialog-shade{background:#10183455}
.cp-dialog label{font-weight:500;font-size:13px}
.cp-dialog :is(input,select,textarea){font-weight:400;min-height:36px;font-size:13px!important}
.cp-dialog-hint{font-size:12px}
@container (max-width:530px){
  .cp-chat-header{gap:4px;padding:0 8px;height:55px;min-height:55px}
  .cp-chat-heading h2{font-size:13px}
  .cp-chat-heading>span,.cp-state{font-size:11px}
  .cp-root .cp-handoff{padding:7px}
  .cp-handoff span,.cp-task time,.cp-task>svg{display:none}
  .cp-desk>div{padding:0 16px}
  .cp-task{gap:9px}
  .cp-composer-row{flex-wrap:wrap}
  .cp-turn{font-size:14px}
}
@media(max-width:760px){
  .cp-side{width:min(330px,90vw)}
  .cp-composer textarea{font-size:16px!important}
  .cp-dialog-shade{padding:12px}
}
.cp-stage{min-width:0;flex:1;display:flex;flex-direction:column}
.cp-tabs,.cp-tabs>div,.cp-tab,.cp-tab>button{display:flex;align-items:center}
.cp-tabs{background:var(--cp-side);border-bottom:1px solid var(--cp-line);padding-right:4px;flex:none}
.cp-tabs>div{overflow:auto;scrollbar-width:thin}
.cp-tab{flex:none;padding:0 6px 0 10px;border-right:1px solid var(--cp-line);height:38px;gap:4px}
.cp-tab:hover{background:var(--cp-hover)}
.cp-tab[data-active=true]{background:var(--cp-bg);box-shadow:inset 0 2px var(--cp-accent)}
.cp-tab>button:first-child{background:none;gap:5px;padding:0;font-size:12px;height:100%;min-width:0}
.cp-tab-copy{display:flex;align-items:center;gap:5px;min-width:0}
.cp-tab-title{max-width:min(170px,36vw);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-tab-meta{display:none;color:var(--cp-muted);font-size:10px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cp-tab-draft{color:var(--cp-accent)}
.cp-tab .cp-icon-btn{width:24px;height:26px}
.cp-chat-header:has(> .cp-tabs)>:is(.cp-chat-heading,.cp-spacer){display:none}
.cp-chat-header>.cp-tabs{flex:1 1 0;min-width:0;height:100%;background:transparent;border:0;padding:0}
.cp-chat-header>.cp-tabs>div{flex:1;min-width:0;height:100%;overflow:auto;scrollbar-width:none}
.cp-chat-header>.cp-tabs .cp-tab{height:46px;padding:0 4px 0 8px;border-right:1px solid var(--cp-line);border-radius:7px 7px 0 0}
.cp-chat-header>.cp-tabs .cp-tab[data-active=true]{background:var(--cp-side);box-shadow:inset 0 -2px var(--cp-accent)}
.cp-chat-header>.cp-tabs .cp-tab>button:first-child{font-size:11px;text-align:left}
.cp-chat-header>.cp-tabs .cp-tab[data-active=true]>button:first-child{gap:5px}
.cp-chat-header>.cp-tabs .cp-tab[data-active=true] .cp-tab-copy{display:grid;align-content:center;justify-items:start;gap:1px}
.cp-chat-header>.cp-tabs .cp-tab[data-active=true] .cp-tab-title{max-width:none;overflow:visible;text-overflow:clip}
.cp-chat-header>.cp-tabs .cp-tab[data-active=true] .cp-tab-meta{display:block}
.cp-header-state{flex:none}
.cp-choices{margin:14px 0 10px;padding:0;border:0;min-width:0}
.cp-choices legend{font-size:13px;margin-bottom:6px;padding:0}
.cp-choices>div{display:flex;gap:6px;flex-wrap:wrap}
.cp-choices button{display:flex;align-items:center;justify-content:center;gap:6px;flex:1 auto;padding:7px 9px;border:1px solid var(--cp-line);border-radius:8px;background:none;font-size:13px}
.cp-choices button:hover{background:var(--cp-soft)}
.cp-choices button[aria-pressed=true]{background:var(--cp-tint);color:var(--cp-accent);border-color:var(--cp-accent)}
.cp-create [role=alert]{font-size:12px;color:var(--cp-warn)}
@media(pointer:coarse){.cp-tab .cp-icon-btn{width:32px;height:34px}.cp-root .cp-thread-tools button{width:30px;height:34px}.cp-thread-row:has(.cp-thread-tools) .cp-thread{padding-right:98px}}

@media(max-width:760px){
  .cp-chat-header>.cp-tabs .cp-tab{padding-left:5px}
  .cp-chat-header>.cp-tabs .cp-tab[data-active=true] .cp-tab-meta{display:none}
}

.cp-section-line{height:100%;display:flex;align-items:center;justify-content:space-between;padding-right:4px}
.cp-root .cp-section-line .cp-icon-btn{width:25px;height:26px}
.cp-section-line .cp-nav-section{padding-block:0}
.cp-root .cp-spaces{padding:5px 9px;margin:1px 0}
.cp-sidebar-footer{display:block;flex:none;padding:0 6px;margin-top:5px}
.cp-usage-heading{display:flex;align-items:center;gap:6px;height:33px}
.cp-root .cp-usage-heading button:first-child{color:var(--cp-fg);font-weight:600}
.cp-usage-heading .cp-connection-menu .cp-popover{left:auto;right:0}
.cp-budgets{max-height:min(30vh,280px);overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;font-size:11px}
.cp-budgets>section{border-top:1px solid var(--cp-line);padding:5px 3px}
.cp-budgets strong{font-size:12px;font-weight:550}
.cp-budgets small{display:block;font-size:11px;color:var(--cp-muted);line-height:1.5}
.cp-budget,.cp-budgets .cp-quota-window{display:grid;align-items:center;grid-template-columns:minmax(0,1fr) 26% 32px;gap:0 6px;margin:2px 0}
.cp-budgets .cp-quota-line:not(.cp-quota-credits){display:contents}
.cp-budget span,.cp-budgets .cp-quota-line span{overflow-wrap:anywhere;line-height:1.4}
.cp-budgets .cp-quota-window strong,.cp-budget b{grid-column:3;grid-row:1;text-align:right;font-size:11px;white-space:nowrap;font-weight:550}
.cp-budgets .cp-quota-meter{height:4px;width:100%;grid-column:2;grid-row:1;border-radius:4px;accent-color:var(--cp-green)}
.cp-budgets .cp-quota-meter{background:linear-gradient(to right,var(--cp-green) var(--cp-quota-value),var(--cp-line) 0)}
.cp-budget time,.cp-budgets .cp-quota-window time{grid-column:1/-1;font-size:10px;color:var(--cp-muted)}
.cp-composer-shell{padding-bottom:12px}
.cp-composer-hint{margin-bottom:0}
.cp-root .cp-history{width:600px}
.cp-history .cp-agent-list{margin-top:12px}
.cp-root .cp-history-row{display:grid;align-items:center;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;background:var(--cp-soft);text-align:left;padding:9px 12px;border-radius:9px;font-size:13px}
.cp-root .cp-history-row:hover{background:var(--cp-hover)}
.cp-history-row strong{font-weight:500;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.cp-history-row span{color:var(--cp-accent);font-size:12px}
.cp-history-row small{grid-column:1/-1;overflow-wrap:anywhere}
@media(max-height:550px){.cp-budgets{max-height:18vh}.cp-sidebar-top{height:42px}.cp-views{margin-block:4px}}

/* Compact Orca-style quota strip. Details stay inside the popover until requested. */
.cp-usage-strip{display:flex;align-items:center;flex-wrap:wrap;gap:7px;min-height:34px;padding:2px 3px;border-top:1px solid var(--cp-line)}
.cp-usage-strip>.cp-menu{flex:none}
.cp-compact-usage-trigger{display:flex!important;align-items:center;gap:4px!important;width:auto!important;height:27px!important;padding:3px 4px!important;border-radius:7px!important;color:var(--cp-muted)}
.cp-compact-usage-trigger:hover,.cp-menu[open]>.cp-compact-usage-trigger{background:var(--cp-hover);color:var(--cp-fg)}
.cp-agent-quota-icon{display:grid;place-items:center;width:18px;height:18px;border-radius:50%;color:var(--cp-account-fg,var(--cp-muted));background:var(--cp-account-bg,var(--cp-soft))}
.cp-compact-percent{font-size:11px;line-height:18px;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--cp-fg)}
.cp-usage-more{display:grid;place-items:center;border:0;background:transparent;color:var(--cp-muted);border-radius:6px;width:25px;height:25px;padding:4px}
.cp-usage-more{margin-left:auto}
.cp-usage-more:hover{background:var(--cp-hover);color:var(--cp-fg)}
.cp-resource-strip{display:flex;align-items:center;gap:8px;padding:0 8px 3px;color:var(--cp-muted);font-size:10px;line-height:16px;white-space:nowrap;overflow:hidden;font-variant-numeric:tabular-nums}
.cp-resource-item{min-width:0;overflow:hidden;text-overflow:ellipsis}
.cp-resource-item b{color:var(--cp-fg);font-weight:600}
.cp-usage-detail{bottom:34px;top:auto;left:0;right:auto;width:280px;max-height:min(58vh,420px);overflow:auto;padding:10px}
.cp-usage-detail>section{display:grid;gap:5px}
.cp-usage-detail>section>strong,.cp-usage-detail>strong{font-size:12px;font-weight:600}
.cp-usage-detail small{display:block;color:var(--cp-muted);font-size:11px;line-height:1.5}
.cp-usage-detail .cp-budget{display:grid;grid-template-columns:minmax(0,1fr) 54px 34px;align-items:center;gap:5px;margin-top:6px;font-size:11px}
.cp-usage-detail .cp-budget .cp-quota-meter{height:4px;width:100%;background:linear-gradient(to right,var(--cp-green) var(--cp-quota-value),var(--cp-line) 0);border-radius:4px}
.cp-usage-detail .cp-budget b{font-size:11px;text-align:right;font-weight:550}
.cp-usage-detail .cp-budget time{grid-column:1/-1;color:var(--cp-muted);font-size:10px}
.cp-usage-detail .cp-quota-window{display:grid;grid-template-columns:minmax(0,1fr) 54px 34px;align-items:center;gap:5px;margin-top:6px}
.cp-usage-detail .cp-quota-line{display:contents}
.cp-usage-detail .cp-quota-line span{font-size:11px}
.cp-usage-detail .cp-quota-window strong{grid-column:3;grid-row:1;font-size:11px;text-align:right;font-weight:550}
.cp-usage-detail .cp-quota-window .cp-quota-meter{grid-column:2;grid-row:1}
.cp-usage-detail .cp-quota-window time{grid-column:1/-1;color:var(--cp-muted);font-size:10px}
.cp-usage-detail .cp-quota-bucket h4{margin:7px 0 0;font-size:11px}
.cp-usage-detail .cp-quota-status{margin:5px 0;font-size:11px}
.cp-rate-limits.cp-compact-quota{flex:none}
@media(max-width:760px){.cp-usage-strip{gap:4px}.cp-usage-detail{position:fixed;left:8px;right:8px;bottom:42px;width:auto;max-height:55vh}.cp-compact-usage-trigger{padding-inline:3px!important}.cp-usage-more{width:29px;height:29px}}

.cp-root :is([data-account-color],[data-agent=agy]:not([data-account-color])){--cp-account-fg:light-dark(#2756ba,#a3bbff);--cp-account-bg:light-dark(#e9efff,#273557)}
.cp-root :is([data-account-color=teal],[data-agent=opencode]:not([data-account-color])){--cp-account-fg:light-dark(#14675d,#8de0d1);--cp-account-bg:light-dark(#def4ef,#1e423d)}
.cp-root :is([data-account-color=violet],[data-agent=gemini]:not([data-account-color])){--cp-account-fg:light-dark(#7043aa,#d1affb);--cp-account-bg:light-dark(#f0e8fb,#3f2e56)}
.cp-root :is([data-account-color=amber],[data-agent=claude]:not([data-account-color])){--cp-account-fg:light-dark(#915411,#ffd098);--cp-account-bg:light-dark(#fff0dc,#51381e)}
.cp-root :is([data-account-color=rose],[data-agent=pi]:not([data-account-color])){--cp-account-fg:light-dark(#a04165,#ffa9c8);--cp-account-bg:light-dark(#fce8ef,#512c3c)}
.cp-root :is([data-account-color=slate],[data-agent=grok]:not([data-account-color])){--cp-account-fg:light-dark(#4b617a,#bacde2);--cp-account-bg:light-dark(#e8eef4,#303c4b)}
.cp-root .cp-account-quota,.cp-root .cp-account-quota:hover,.cp-root .cp-menu[open]>.cp-account-quota{background:var(--cp-account-bg);color:var(--cp-account-fg);padding-inline:7px!important}
.cp-account-quota .cp-compact-percent{color:inherit;font-weight:600}
.cp-account-quota-dot{width:6px;height:6px;border-radius:50%;background:currentColor}
`;
