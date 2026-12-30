import { DESK_CSS } from "./desk-styles.js";
import { COMPOSER_CSS } from './composer-styles.js';
export const CSS = `
.cp-root .cp-dialog.cp-project-dialog{width:min(560px,94vw);max-width:100%}


.cp-candidates{max-height:32vh;overflow:auto;margin:10px 0}.cp-candidates button{display:grid;width:100%;text-align:left;gap:4px;padding:9px;background:transparent;color:inherit;border:0;border-bottom:1px solid var(--cp-line);cursor:pointer;overflow-wrap:anywhere}.cp-candidates button:hover{background:var(--cp-soft)}.cp-candidates small{color:var(--cp-muted)}.cp-candidates button:disabled{opacity:.55}

.cp-agent-options{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.cp-agent-queue{font-size:12px;max-height:120px;overflow:auto;padding:4px 10px;background:var(--cp-soft);border-radius:10px;margin-bottom:6px}
.cp-agent-queue>div{display:flex;gap:8px;justify-content:space-between;padding:4px 0}.cp-agent-queue-heading{display:block!important;color:var(--cp-muted);font-size:11px}
.cp-agent-queue span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}
.cp-agent-choice{display:flex;align-items:center;gap:4px;max-width:100%;min-width:0;background:var(--cp-soft);border-radius:9px;padding:0 6px 0 9px;font-size:12px;line-height:30px}
.cp-agent-choice span,.cp-context-usage{white-space:nowrap;color:var(--cp-muted);font-size:11px}
.cp-agent-choice select{border:0;min-width:0;max-width:min(200px,48vw);color:inherit;background:transparent;font:inherit;cursor:pointer;text-overflow:ellipsis;padding:0 2px}
.cp-agent-choice option{color:var(--cp-fg);background:var(--cp-bg)}
.cp-agent-slash{position:absolute;bottom:calc(100% + 5px);left:0;width:min(100%,440px);max-height:min(32vh,340px);overflow:auto;z-index:5;border:1px solid var(--cp-line);background:var(--cp-bg);border-radius:12px;padding:5px;box-shadow:0 6px 20px #0002}
.cp-agent-slash button{display:flex;text-align:left;gap:10px;align-items:baseline;width:100%;padding:7px 10px;border:0;border-radius:7px;background:none;color:inherit;cursor:pointer}
.cp-agent-slash button[aria-selected=true],.cp-agent-slash button:hover{background:var(--cp-soft)}
.cp-agent-slash small{flex:1;color:var(--cp-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cp-agent-slash strong{font-weight:500;overflow-wrap:anywhere;max-width:80%}
.cp-root .cp-agent-list{display:grid;gap:10px;max-height:60vh;overflow:auto}.cp-agent-list small{color:var(--cp-muted)}.cp-root .cp-dialog{max-height:90dvh;overflow:auto}
.cp-root{--cp-bg:light-dark(#fff,#171717);--cp-side:light-dark(#f9f9f9,#202020);--cp-fg:light-dark(#262626,#ededed);--cp-muted:light-dark(#858585,#a0a0a0);--cp-line:light-dark(#ededed,#343434);--cp-hover:light-dark(#ededed,#303030);--cp-soft:light-dark(#f3f3f3,#292929);height:100%;min-height:0;display:flex;flex-direction:column;background:var(--cp-bg);color:var(--cp-fg);font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;isolation:isolate}
.cp-root *{box-sizing:border-box}.cp-root button,.cp-root input,.cp-root textarea,.cp-root select{font:inherit;color:inherit}.cp-root button{cursor:pointer}.cp-root button:disabled{cursor:default;opacity:.4}.cp-root button:focus-visible,.cp-root summary:focus-visible,.cp-root input:focus-visible,.cp-root select:focus-visible,.cp-root textarea:focus-visible{outline:2px solid light-dark(#626262,#b5b5b5);outline-offset:3px}.cp-root button{border:0}.cp-spacer{flex:1;min-width:0}
.cp-main{display:flex;flex:1;min-height:0;position:relative;overflow:hidden}.cp-side{width:252px;flex:0 0 252px;min-height:0;background:var(--cp-side);border-right:1px solid var(--cp-line);display:flex;flex-direction:column;padding:0 8px 8px}.cp-side.closed{display:none}.cp-sidebar-top{height:57px;display:flex;gap:3px;align-items:center;padding:0 6px}.cp-sidebar-top strong{font-size:17px;font-weight:650;letter-spacing:-.4px}.cp-icon-btn{display:inline-flex;align-items:center;justify-content:center;background:transparent;border-radius:7px;width:30px;height:30px;flex:none;padding:5px;color:var(--cp-muted)}.cp-icon-btn:hover{background:var(--cp-hover);color:var(--cp-fg)}.cp-side-tools{padding:0 5px 10px}.cp-search{width:100%;border:1px solid var(--cp-line);border-radius:9px;background:var(--cp-bg);padding:8px 10px;min-width:0;outline:none;font-size:13px!important}.cp-list-scroll{flex:1;min-height:0;overflow:auto;scrollbar-width:thin;scrollbar-color:transparent transparent}.cp-list-scroll:hover{scrollbar-color:var(--cp-line) transparent}.cp-nav-section{padding:5px 10px;color:var(--cp-muted);font-size:11px}.cp-project-empty{padding:5px 10px 5px 30px;color:var(--cp-muted);font-size:10px}.cp-load-more{margin:4px 8px;width:calc(100% - 16px);background:var(--cp-soft);border-radius:7px;padding:7px;font-size:11px!important}.cp-list-status{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--cp-muted)}.cp-navigation-warning{font-size:10px;color:var(--cp-muted);padding:6px 10px}.cp-list-inner{position:relative;min-width:0}.cp-list-row{position:absolute;left:0;right:0;padding:1px 0}.cp-group{width:100%;height:100%;display:flex;align-items:center;gap:9px;background:transparent;padding:0 10px;border-radius:7px;text-align:left;font-size:13px!important}.cp-group:hover{background:var(--cp-hover)}.cp-group-name{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.cp-rotated{transform:rotate(90deg)}.cp-thread{width:100%;height:100%;display:flex;align-items:center;gap:9px;text-align:left;padding:0 10px 0 30px;background:transparent;border-radius:7px;font-size:13px!important}.cp-thread:hover,.cp-thread.selected{background:var(--cp-hover)}.cp-thread-title{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1}.cp-show-more{background:transparent;color:var(--cp-muted)!important;margin-left:30px;padding:4px 0;font-size:12px!important}.cp-show-more:hover{color:var(--cp-fg)!important}.cp-occupied-dot{height:6px;width:6px;flex:none;background:#c39138;border-radius:50%}.cp-sidebar-footer{border-top:1px solid var(--cp-line);padding:8px 4px 0}.cp-connection-menu>summary{display:flex!important;width:100%!important;justify-content:flex-start!important;gap:8px;padding:6px!important;font-size:12px!important}.cp-connection-menu .cp-popover{bottom:38px;top:auto;left:0;right:auto;min-width:222px}.cp-connection-menu .cp-popover p{font-size:11px;color:var(--cp-muted);padding:4px 9px;margin:0;overflow-wrap:anywhere}.cp-other-approvals{margin:8px 4px;padding:8px;border-radius:8px;background:light-dark(#fff5e6,#3c3021);font-size:12px;display:flex;flex-direction:column;gap:4px}.cp-sidebar-backdrop{display:none}
.cp-preview{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;position:relative;background:var(--cp-bg)}.cp-chat-header{height:57px;min-height:57px;display:flex;align-items:center;gap:10px;padding:0 18px;border-bottom:1px solid var(--cp-line);flex:none}.cp-chat-heading{min-width:0;display:flex;align-items:center;gap:10px}.cp-chat-heading h2{font-size:13px;font-weight:500;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cp-chat-heading>span{font-size:11px;color:var(--cp-muted);white-space:nowrap;max-width:150px;overflow:hidden;text-overflow:ellipsis}.cp-chat-header>svg{flex:none;color:var(--cp-muted)}.cp-subtle-state{display:flex;align-items:center;gap:7px;font-size:11px;color:var(--cp-muted);white-space:nowrap}.cp-chat-details{display:flex;flex-wrap:wrap;gap:6px 18px;padding:10px 24px;border-bottom:1px solid var(--cp-line);font-size:11px;color:var(--cp-muted);overflow-wrap:anywhere}.cp-thread-id{font-family:ui-monospace,monospace}.cp-preview-body{flex:1;min-height:0;display:flex;flex-direction:column}.cp-turn-scroll{height:100%;overflow:auto;position:relative;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--cp-line) transparent}.cp-turn-inner{position:relative;width:100%;max-width:816px;margin:0 auto}.cp-turn-slot{position:absolute;left:0;right:0;padding:26px 28px 12px;min-height:1px}.cp-turn{font-size:14px;line-height:1.85}.cp-message{margin:0 0 20px}.cp-message-user{display:table;margin:0 0 28px auto;max-width:90%;border-radius:16px;padding:10px 16px;background:var(--cp-soft)}.cp-message-agent{padding:0}.cp-markdown{overflow-wrap:anywhere}.cp-markdown p{margin:0 0 12px}.cp-markdown p:last-child{margin-bottom:0}.cp-markdown h1,.cp-markdown h2,.cp-markdown h3{margin:24px 0 10px;font-size:1.18em;font-weight:600}.cp-markdown h1:first-child,.cp-markdown h2:first-child,.cp-markdown h3:first-child{margin-top:0}.cp-markdown ul,.cp-markdown ol{padding-left:24px;margin:10px 0}.cp-markdown li{padding-left:3px;margin:5px 0}.cp-markdown a{color:inherit;text-decoration-color:var(--cp-muted);text-underline-offset:3px}.cp-markdown code{background:var(--cp-soft);font:12px/1.7 ui-monospace,SFMono-Regular,Consolas,monospace;border-radius:4px;padding:2px 5px}.cp-markdown pre{background:var(--cp-side);border:1px solid var(--cp-line);border-radius:10px;padding:14px;overflow:auto;margin:14px 0}.cp-markdown pre code{background:none;padding:0;white-space:pre}.cp-markdown table{display:block;max-width:100%;overflow:auto;border-collapse:collapse;font-size:13px;margin:14px 0}.cp-markdown th,.cp-markdown td{border:1px solid var(--cp-line);padding:7px 10px;text-align:left}.cp-markdown blockquote{margin:12px 0;padding-left:14px;border-left:3px solid var(--cp-line);color:var(--cp-muted)}.cp-markdown img{max-width:100%;border-radius:8px}.cp-markdown hr{border:0;border-top:1px solid var(--cp-line);margin:24px 0}
.cp-execution-group,.cp-reasoning{margin:12px 0 20px;color:var(--cp-muted);font-size:12px}.cp-execution-group>summary,.cp-reasoning>summary,.cp-tool-detail>summary{list-style:none;display:flex;align-items:center;gap:8px;cursor:pointer;min-width:0}.cp-execution-group>summary::-webkit-details-marker,.cp-reasoning>summary::-webkit-details-marker,.cp-tool-detail>summary::-webkit-details-marker{display:none}.cp-execution-group>summary:hover,.cp-reasoning>summary:hover{color:var(--cp-fg)}.cp-execution-group[open]>summary>svg:last-child,.cp-reasoning[open]>summary>svg{transform:rotate(90deg)}.cp-tool-detail{margin:7px 0 7px 7px;border-left:1px solid var(--cp-line);padding:4px 0 4px 14px}.cp-tool-detail pre{font:11px/1.7 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0;max-height:300px;overflow:auto;color:var(--cp-fg);background:var(--cp-side);padding:10px;border-radius:6px}.cp-reasoning .cp-markdown{padding:8px 0 0 16px}.cp-turn-foot{display:flex;align-items:center;gap:7px;font-size:11px;color:var(--cp-muted);margin-top:10px}.cp-turn-foot:has(+*){margin-bottom:10px}.cp-plan{background:var(--cp-side);padding:8px 12px;border-radius:8px;font-size:12px;margin:10px 0}.cp-history-page{display:flex;flex:none;align-items:center;justify-content:center;gap:8px;padding:5px 10px;color:var(--cp-muted);font-size:12px}.cp-history-page+.cp-turn-scroll{flex:1;min-height:0}.cp-history-loading{text-align:center;padding:8px;color:var(--cp-muted);font-size:11px}.cp-jump-bottom{position:sticky;bottom:12px;left:calc(50% - 56px);display:flex;gap:6px;align-items:center;border:1px solid var(--cp-line)!important;border-radius:20px;background:var(--cp-bg);box-shadow:0 2px 10px #0000000a;padding:6px 12px;font-size:11px!important;z-index:2}
.cp-composer-shell{width:100%;max-width:816px;margin:0 auto;padding:10px 28px 0;flex:none}.cp-composer{border:1px solid var(--cp-line);border-radius:22px;box-shadow:0 3px 18px #00000006;background:var(--cp-bg);padding:12px 12px 10px;position:relative}.cp-composer:focus-within{border-color:light-dark(#d1d1d1,#555)}.cp-composer textarea{border:0;resize:vertical;outline:none!important;box-shadow:none;width:100%;min-height:54px;max-height:180px;background:transparent;padding:1px 3px 7px;font-size:14px!important;line-height:1.65;display:block}.cp-composer textarea::placeholder{color:var(--cp-muted)}.cp-composer-row{display:flex;align-items:center;gap:5px;min-width:0}.cp-approval-mode{display:flex;align-items:center;gap:4px;color:var(--cp-muted);font-size:11px;white-space:nowrap}.cp-model-button{display:flex;align-items:center;gap:5px;background:transparent;padding:4px 5px;border-radius:7px;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px!important;min-width:0}.cp-model-button:hover{background:var(--cp-hover)}.cp-send{height:30px;width:30px;flex:none;display:flex;align-items:center;justify-content:center;border-radius:50%;background:var(--cp-fg);color:var(--cp-bg)!important}.cp-send:disabled{background:var(--cp-soft);color:var(--cp-muted)!important;opacity:1}.cp-composer-hint{font-size:10px;color:var(--cp-muted)}.cp-composer-options{position:relative}.cp-send-menu{bottom:38px;top:auto!important;right:0!important;min-width:150px}
.cp-menu{position:relative;flex:none}.cp-menu>summary{list-style:none;display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:7px;cursor:pointer;color:var(--cp-muted)}.cp-menu>summary::-webkit-details-marker{display:none}.cp-menu>summary:hover,.cp-menu[open]>summary,.cp-menu>summary.active{background:var(--cp-hover);color:var(--cp-fg)}.cp-popover{position:absolute;top:36px;right:0;z-index:20;min-width:180px;max-width:min(320px,calc(100vw - 32px));padding:5px;border:1px solid var(--cp-line);border-radius:11px;background:var(--cp-bg);box-shadow:0 6px 28px #00000012}.cp-popover>button{display:block;width:100%;text-align:left;background:none;border-radius:6px;padding:7px 10px;font-size:12px}.cp-popover>button:hover{background:var(--cp-hover)}.cp-popover .danger{color:light-dark(#b04444,#ed9999)}.cp-filter-popover{width:210px;padding:12px;display:flex;flex-direction:column;gap:10px}.cp-filter-popover label{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--cp-muted)}.cp-select{width:100%;border:1px solid var(--cp-line);border-radius:7px;background:var(--cp-bg);padding:7px;min-width:0;font-size:12px!important}.cp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--cp-line)!important;border-radius:8px;padding:6px 12px;background:var(--cp-bg);font-size:12px!important;white-space:nowrap}.cp-btn:hover{background:var(--cp-hover)}.cp-btn.primary{background:var(--cp-fg);color:var(--cp-bg);border-color:transparent!important}.cp-link{background:none;color:inherit;text-decoration:underline;text-underline-offset:3px;padding:0;font-size:11px!important;white-space:nowrap}.cp-readonly-banner{width:calc(100% - 56px);max-width:760px;margin:10px auto 24px;border:1px solid var(--cp-line);border-radius:14px;padding:14px 16px;display:flex;align-items:center;gap:16px;flex:none}.cp-readonly-banner>div{display:flex;flex:1;min-width:0;flex-direction:column;gap:2px}.cp-readonly-banner strong{font-size:12px;font-weight:500}.cp-readonly-banner span{color:var(--cp-muted);font-size:11px}.cp-unsafe-banner{max-width:760px;width:calc(100% - 56px);margin:10px auto 0;padding:10px 12px;border:1px solid light-dark(#ebd9ba,#5e4d32);border-radius:10px;background:light-dark(#fffbf3,#2d261c);display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:11px}.cp-unsafe-banner>div{display:flex;flex-direction:column;flex:1;min-width:150px}.cp-unsafe-banner span{color:var(--cp-muted)}
.cp-approvals{flex:none;max-height:34%;overflow:auto;width:100%;max-width:816px;padding:0 28px;margin:0 auto}.cp-approval-heading{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--cp-muted);margin:4px 0}.cp-approval-heading span{margin-left:auto}.cp-approval{border:1px solid light-dark(#e7d8bd,#5b4a31);background:light-dark(#fffdf8,#2a251c);border-radius:12px;margin:6px 0;padding:12px 14px}.cp-approval h4{font-size:12px;margin:0 0 8px;font-weight:600}.cp-approval pre{font:11px/1.6 ui-monospace,monospace;margin:7px 0;padding:8px;background:var(--cp-bg);border:1px solid var(--cp-line);border-radius:7px;max-height:150px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}.cp-approval-meta{font-size:11px;color:var(--cp-muted);overflow-wrap:anywhere}.cp-approval-actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}.cp-approval-actions .danger{color:light-dark(#a84848,#eeaaaa)}.cp-notices{max-height:140px;overflow:auto;flex:none}.cp-notice-box{display:flex;gap:10px;align-items:center;margin:8px 24px;padding:9px 12px;border-radius:9px;background:var(--cp-side);font-size:11px;overflow-wrap:anywhere}.cp-notice-box>span:first-child{flex:1;min-width:0;line-height:1.55}.cp-error-box{margin:12px 20px;padding:12px;border:1px solid light-dark(#e5bbbb,#6e4040);border-radius:9px;font-size:12px;color:light-dark(#a34444,#eeaaaa)}.cp-error-box .cp-btn{margin-top:8px}.cp-center{padding:32px 18px;text-align:center;color:var(--cp-muted);font-size:12px;margin:auto}.cp-center strong{display:block;font-size:15px;font-weight:500;color:var(--cp-fg);margin-bottom:8px}.cp-skeleton{height:40px;margin:15px;border-radius:8px;background:var(--cp-soft);animation:cp-fade 1.5s ease-in-out infinite alternate}.cp-spinner{display:inline-block;width:12px;height:12px;flex:none;border:1.5px solid var(--cp-line);border-top-color:var(--cp-muted);border-radius:50%;animation:cp-spin 1s linear infinite}.cp-dialog-shade{position:absolute;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:#00000033;padding:20px}.cp-dialog{width:390px;max-width:100%;max-height:90%;overflow:auto;padding:20px;border:1px solid var(--cp-line);border-radius:16px;background:var(--cp-bg);box-shadow:0 15px 60px #00000020}.cp-dialog>header{display:flex;align-items:center;margin-bottom:15px}.cp-dialog h3{font-size:16px;font-weight:550;flex:1;margin:0}.cp-dialog label{display:flex;flex-direction:column;gap:6px;margin:14px 0;font-size:12px}.cp-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:22px}.cp-dialog-hint{font-size:11px;color:var(--cp-muted);margin:0 0 14px}

.cp-chat-workspace{flex:1;display:flex;min-width:0;min-height:0;position:relative;overflow:hidden}.cp-file-preview{flex:none;min-width:280px;max-width:calc(100% - 320px);display:flex;flex-direction:column;min-height:0;background:var(--cp-bg);border-left:1px solid var(--cp-line);position:relative;z-index:10}.cp-file-header{height:57px;flex:none;display:flex;align-items:center;gap:5px;padding:0 12px;border-bottom:1px solid var(--cp-line)}.cp-file-header strong{font-size:12px;font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cp-file-header a{text-decoration:none;font-size:11px!important;padding:4px 8px}.cp-file-path{flex:none;font-size:11px;color:var(--cp-muted);padding:8px 12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border-bottom:1px solid var(--cp-line)}.cp-file-toolbar{display:flex;align-items:center;gap:8px;padding:8px 12px;font-size:11px;border-bottom:1px solid var(--cp-line);flex:none}.cp-file-toolbar button{font-size:11px!important;padding:3px 8px}.cp-file-toolbar [aria-pressed=true]{background:var(--cp-soft)}.cp-file-content{min-height:0;flex:1;overflow:auto;position:relative}.cp-file-message{padding:18px;font-size:12px;overflow-wrap:anywhere}.cp-file-message button{display:block;margin-top:12px}.cp-file-code{margin:0;padding:12px 0;white-space:pre;min-width:max-content;font:12px/1.8 ui-monospace,SFMono-Regular,Consolas,monospace}.cp-file-code-line{display:block;padding:0 14px 0 0;min-height:1.8em}.cp-file-line-number{display:inline-block;user-select:none;text-align:right;min-width:54px;padding:0 12px;color:var(--cp-muted)}.cp-file-highlight{background:light-dark(#fff1bd,#473c1b)}.cp-file-markdown{padding:18px;font-size:13px}.cp-file-image{display:block;max-width:100%;height:auto;object-fit:contain;margin:auto}.cp-file-pdf{border:0;width:100%;height:100%;min-height:320px}.cp-file-resize{position:absolute;left:-4px;top:0;bottom:0;width:7px;cursor:col-resize;z-index:2;touch-action:none}.cp-file-resize:hover,.cp-file-resize:focus{background:var(--cp-line)}.cp-file-backdrop{position:absolute;inset:0;background:#0005;z-index:39}.cp-file-backdrop:focus-visible{outline-offset:-3px}@media(max-width:999px){.cp-file-preview{position:absolute;top:0;right:0;bottom:0;width:min(620px,94%)!important;max-width:94%;min-width:min(280px,94%);z-index:40;box-shadow:-8px 0 32px #0002}.cp-file-resize{display:none}}
@keyframes cp-spin{to{transform:rotate(360deg)}}@keyframes cp-fade{to{opacity:.45}}@media(prefers-reduced-motion:reduce){.cp-root *{animation:none!important;scroll-behavior:auto!important}}@media(max-width:1000px){.cp-side{width:230px;flex-basis:230px}.cp-chat-heading>span{display:none}.cp-chat-header{padding:0 12px}.cp-approval-mode{font-size:10px}.cp-model-button{max-width:160px}}@media(max-width:760px){.cp-side{position:absolute;left:0;top:0;bottom:0;z-index:31;width:260px;box-shadow:8px 0 32px #00000012}.cp-sidebar-backdrop{display:block;position:absolute;inset:0;z-index:30;background:#00000028}.cp-chat-header{height:50px;min-height:50px;gap:8px}.cp-chat-heading h2{font-size:12px}.cp-turn-slot{padding:22px 18px 10px}.cp-composer-shell{padding:8px 12px 0}.cp-composer{border-radius:18px;padding:10px}.cp-model-button{max-width:140px}.cp-approval-mode{max-width:70px;overflow:hidden;font-size:10px}.cp-composer-row{gap:2px}.cp-composer-hint{margin-bottom:7px}.cp-readonly-banner{width:calc(100% - 24px);margin-bottom:14px;padding:12px;gap:10px}.cp-readonly-banner span{font-size:10px}.cp-approvals{padding:0 12px;max-height:32%}.cp-unsafe-banner{width:calc(100% - 24px);gap:8px}.cp-subtle-state{font-size:0}.cp-chat-details{padding:10px 16px}}
${COMPOSER_CSS}
.cp-root .cp-nav-section-toggle{height:100%;display:inline-flex;align-items:center;gap:5px;background:transparent;border-radius:7px;color:var(--cp-muted);font-size:11px}
.cp-nav-section-toggle:hover{background:var(--cp-hover)}
.cp-thread.cp-thread-standalone{padding-left:10px}
.cp-root{position:relative}
.cp-group-row{height:100%;display:flex;align-items:center;border-radius:8px;padding-right:4px}
.cp-group-row:hover,.cp-group-row:focus-within,.cp-group-row.menu-open{background:var(--cp-soft)}
.cp-group-row .cp-group{flex:1;min-width:0;gap:7px;padding:0 5px 0 7px;background:transparent}
.cp-group-chevron,.cp-group-folder{flex:none;color:var(--cp-muted)}
.cp-group-chevron{transition:transform .15s ease}
.cp-group-row.current-project .cp-group-folder{color:var(--cp-fg)}
.cp-project-tools{display:flex;align-items:center;gap:1px;opacity:0;visibility:hidden;pointer-events:none}
.cp-group-row:hover .cp-project-tools,.cp-group-row:focus-within .cp-project-tools,.cp-group-row.menu-open .cp-project-tools{opacity:1;visibility:visible;pointer-events:auto}
.cp-root .cp-project-tools button{width:25px;height:26px;border-radius:6px}
.cp-project-tools button[aria-expanded=true]{background:var(--cp-hover);color:var(--cp-fg)}
.cp-thread:not(.cp-thread-standalone){position:relative;padding-left:37px}
.cp-thread:not(.cp-thread-standalone)::before{content:'';position:absolute;left:15px;top:-1px;bottom:-1px;border-left:1px solid var(--cp-line)}
.cp-thread.selected{background:light-dark(#e9edf2,#30353b)}
.cp-thread-row{position:relative;height:100%}
.cp-thread-tools{position:absolute;right:4px;top:50%;transform:translateY(-50%);display:flex;align-items:center;gap:1px;opacity:0;pointer-events:none}
.cp-thread-row:hover .cp-thread-tools,.cp-thread-row:focus-within .cp-thread-tools{opacity:1;pointer-events:auto}
.cp-root .cp-thread-tools button{width:23px;height:24px;padding:4px;border-radius:5px}
.cp-thread-row:has(.cp-thread-tools):hover .cp-thread,.cp-thread-row:has(.cp-thread-tools):focus-within .cp-thread{padding-right:78px}
.cp-project-empty,.cp-show-more{padding-left:37px}
.cp-show-more{margin-left:0}
.cp-unread-dot{width:7px;height:7px;flex:none;border-radius:50%;background:light-dark(#2563eb,#82aaff)}
.cp-attachments{display:flex;flex-wrap:wrap;gap:8px}
.cp-draft-attachments{margin:0 3px 9px}
.cp-message-user .cp-attachments:not(:last-child){margin-bottom:9px}
.cp-image-attachment{position:relative;min-width:0}
.cp-image-thumb{display:flex;align-items:center;justify-content:center;overflow:hidden;width:96px;height:80px;padding:0;border-radius:9px;background:var(--cp-bg);border:1px solid var(--cp-line)!important}
.cp-draft-attachments .cp-image-thumb{width:64px;height:56px}
.cp-image-thumb img{display:block;width:100%;height:100%;object-fit:contain}
.cp-markdown img[role=button]{cursor:zoom-in}
.cp-image-dialog{width:min(880px,100%);padding:16px}
.cp-image-dialog h3{min-width:0;overflow-wrap:anywhere}
.cp-image-dialog-body{display:grid;place-items:center;min-height:64px}
.cp-image-dialog-body img{display:block;max-width:100%;max-height:68dvh;object-fit:contain}
.cp-image-dialog .cp-dialog-actions{margin-top:12px}
.cp-execution-label,.cp-operation-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-execution-group>summary svg,.cp-operation-item svg{flex:none}
.cp-operation-list{display:grid;gap:4px;min-width:0}
.cp-operation-item{display:flex;align-items:center;gap:8px;min-width:0}
.cp-tool-standalone{padding:0;margin:9px 0;border-left:0;color:var(--cp-muted);font-size:12px}
.cp-tool-standalone>summary:hover{color:var(--cp-fg)}
.cp-tool-chevron{flex:none}.cp-tool-detail[open]>summary>.cp-tool-chevron{transform:rotate(90deg)}
.cp-turn>.cp-message-agent{line-height:1.68;margin-bottom:14px}
.cp-turn>.cp-execution-group,.cp-turn>.cp-tool-standalone,.cp-turn>.cp-collaboration-activity,.cp-turn>.cp-reasoning{font-size:13px;margin:0 0 14px}
.cp-execution-group>.cp-collaboration-activity{margin:8px 0 8px 16px}
.cp-thinking-state{color:var(--cp-muted);animation:cp-fade 1.25s ease-in-out infinite alternate}
@media(prefers-reduced-motion:reduce){.cp-thinking-state{animation:none}}
.cp-project-popover{top:auto;right:auto;z-index:35;width:190px;min-width:0;max-height:calc(100% - 16px);overflow:auto;visibility:hidden}
.cp-project-popover>button{display:flex;align-items:center;gap:9px}
.cp-project-popover>button svg{flex:none}
.cp-project-option-end{margin-left:auto;color:var(--cp-muted)}
.cp-project-popover hr{margin:4px 4px;border:0;border-top:1px solid var(--cp-line)}
.cp-project-popover-feedback{margin:5px 8px;font-size:11px;color:var(--cp-muted)}
.cp-sidebar-footer{display:flex;align-items:center;gap:4px}
.cp-sidebar-footer>.cp-connection-menu{flex:1;min-width:0}
.cp-attachment-fallback{padding:4px;font-size:10px;line-height:1.3;overflow-wrap:anywhere;max-width:100%}
.cp-root .cp-attachment-remove{position:absolute;top:3px;right:3px;display:grid;place-items:center;width:19px;height:19px;border-radius:50%;padding:0;background:#242424;color:#fff;font-size:14px;line-height:1}
@media (hover:none){.cp-project-tools,.cp-thread-tools{opacity:1;visibility:visible;pointer-events:auto}.cp-thread-row:has(.cp-thread-tools) .cp-thread{padding-right:78px}}
.cp-collaboration-activity{margin:10px 0 15px;font-size:12px;color:var(--cp-muted)}
.cp-collaboration-activity>summary{display:flex;align-items:center;gap:8px;cursor:pointer;list-style:none}
.cp-collaboration-activity>summary::-webkit-details-marker{display:none}
.cp-collaboration-activity>summary:hover{color:var(--cp-fg)}
.cp-collaboration-activity[open]>summary>svg{transform:rotate(90deg)}
.cp-agent-markers{display:inline-flex;align-items:center;gap:5px;flex:none}
.cp-agent-markers:empty{display:none}
.cp-agent-marker{display:inline-block;width:9px;height:9px;border-radius:3px;transform:rotate(20deg);flex:none;background:var(--cp-agent-marker-color,var(--cp-muted))}
.cp-agent-marker[data-accent="0"]{--cp-agent-marker-color:light-dark(#277d53,#7fc4a3)}
.cp-agent-marker[data-accent="1"]{--cp-agent-marker-color:light-dark(#ac6a14,#f0b465)}
.cp-agent-marker[data-accent="2"]{--cp-agent-marker-color:light-dark(#5c62b5,#a8abec)}
.cp-agent-marker[data-accent="3"]{--cp-agent-marker-color:light-dark(#aa4b74,#e89aba)}
.cp-agent-marker[data-accent="4"]{--cp-agent-marker-color:light-dark(#237c95,#7fbdce)}
.cp-agent-marker[data-accent="5"]{--cp-agent-marker-color:light-dark(#8b5aa9,#cba3e1)}
.cp-collaboration-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.cp-collaboration-timeline{display:grid;gap:6px;margin:7px 0 0 4px;padding:0 0 0 12px;border-left:1px solid var(--cp-line);list-style:none}
.cp-collaboration-event{display:flex;align-items:center;gap:8px;min-width:0;overflow-wrap:anywhere}

.cp-rate-limits{flex:none}
.cp-root .cp-rate-limits>summary{width:36px;height:36px;border-radius:50%;padding:0;display:grid;place-items:center}
.cp-quota-ring{--cp-quota-ink:var(--cp-muted);display:grid;place-items:center;width:32px;aspect-ratio:1}
.cp-quota-ring.connected{--cp-quota-ink:light-dark(#197743,#60cd91)}
.cp-quota-ring>*{grid-area:1/1}
.cp-quota-ring svg{display:block;width:100%;height:100%}
.cp-quota-track{stroke:color-mix(in srgb,var(--cp-quota-ink) 21%,var(--cp-line))}
.cp-quota-progress{stroke:var(--cp-quota-ink);transform:rotate(-90deg);transform-origin:center}
.cp-quota-ring>strong{color:var(--cp-quota-ink);font-size:11px;line-height:1;font-weight:650;font-variant-numeric:tabular-nums}
.cp-quota-popover{bottom:40px;top:auto;left:0;right:auto;width:222px;max-height:min(65vh,440px);overflow:auto;padding:10px}
.cp-quota-popover-cards{width:304px;max-width:calc(100vw - 24px);padding:11px 12px}
.cp-quota-line{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px}
.cp-quota-line strong{font-weight:600;overflow-wrap:anywhere}
.cp-quota-popover>header{padding-bottom:7px}
.cp-quota-window{display:grid;gap:4px;margin-top:8px}
.cp-quota-window time,.cp-quota-status{font-size:10px;color:var(--cp-muted)}
.cp-quota-status{margin:6px 0 0}
.cp-quota-bucket>h4{font-weight:550;font-size:11px;margin:8px 0 0;overflow-wrap:anywhere}
.cp-quota-meter{height:4px;border-radius:3px;background:linear-gradient(to right,var(--cp-muted) var(--cp-quota-value),var(--cp-line) 0)}
.cp-quota-credits{margin-top:8px;padding-top:7px;border-top:1px solid var(--cp-line)}
.cp-quota-popover>.cp-quota-card-entry{display:flex;width:100%;text-align:left;margin-top:9px;background:var(--cp-soft);gap:9px}
.cp-quota-popover>.cp-quota-card-entry:hover{background:var(--cp-hover)}
.cp-quota-card-list{list-style:none;padding:0;margin:0}
.cp-quota-card{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--cp-line);font-size:12px}
.cp-quota-card:last-child{padding-bottom:3px}
.cp-quota-card-info{display:grid;gap:2px;min-width:0}
.cp-quota-card-info strong{font-weight:600;overflow-wrap:anywhere}
.cp-quota-card-description,.cp-quota-card time{white-space:normal;overflow-wrap:anywhere;color:var(--cp-muted);font-size:11px}
.cp-root .cp-quota-card-use{flex:none;white-space:nowrap;background:var(--cp-soft);border-radius:8px;padding:5px 8px;font-size:11px;font-weight:550;line-height:1.45}
.cp-root .cp-quota-card-use:hover:not(:disabled){background:var(--cp-hover)}
.cp-quota-card-result{margin:6px 0;font-size:11px;overflow-wrap:anywhere}
.cp-quota-card-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:9px}
${DESK_CSS}

.cp-root .cp-dialog.cp-agent-settings{width:min(580px,94vw);max-width:100%;max-height:min(86dvh,720px);padding:0;display:flex;flex-direction:column;overflow:hidden}
.cp-agent-settings>header{padding:16px 20px 10px;margin:0;flex:none}
.cp-as-tabs{display:flex;gap:12px;padding:0 20px;border-bottom:1px solid var(--cp-line);flex:none}
.cp-as-tabs button{display:inline-flex;align-items:center;gap:6px;background:none;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;color:var(--cp-muted);padding:8px 2px 10px;font-size:13px;font-weight:500;transition:color .15s,border-color .15s}
.cp-as-tabs button:hover{color:var(--cp-fg)}
.cp-as-tabs button[aria-pressed=true]{color:var(--cp-fg);border-bottom-color:var(--cp-accent);font-weight:600}
.cp-as-tab-count{font-size:11px;font-weight:550;font-variant-numeric:tabular-nums;padding:1px 6px;border-radius:999px;background:var(--cp-soft);color:var(--cp-muted)}
.cp-as-tabs button[aria-pressed=true] .cp-as-tab-count{background:var(--cp-tint);color:var(--cp-accent)}
.cp-as-body{flex:1;min-height:0;overflow-y:auto;padding:14px 20px 20px;scrollbar-width:thin}
.cp-as-alert{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px 8px 12px;margin-bottom:12px;border-radius:10px;border:1px solid light-dark(#e5bbbb,#6e4040);background:light-dark(#fff6f6,#2d1e1e);color:light-dark(#a34444,#f0b0b0);font-size:12px}
.cp-as-alert .cp-icon-btn{width:24px;height:24px;color:inherit}
.cp-as-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.cp-as-summary{margin:0;font-size:12px;color:var(--cp-muted);line-height:1.5}
.cp-as-summary.warn{color:var(--cp-warn);font-weight:500}
.cp-as-detect-btn{padding:5px 10px;flex-shrink:0}
.cp-as-spin{animation:cp-spin .8s linear infinite}
.cp-as-empty{padding:28px 16px;text-align:center;color:var(--cp-muted);font-size:13px;border:1px dashed var(--cp-line);border-radius:12px}
.cp-as-list{display:grid;gap:8px}
.cp-as-card{border:1px solid var(--cp-line);border-radius:12px;background:var(--cp-bg);padding:10px 12px;transition:border-color .15s,background .15s}
.cp-as-card[data-default=true]{border-color:color-mix(in srgb,var(--cp-accent) 40%,var(--cp-line));background:color-mix(in srgb,var(--cp-tint) 22%,var(--cp-bg))}
.cp-as-card[data-state=disabled]{background:var(--cp-side)}
.cp-as-card[data-state=missing]{background:var(--cp-side);border-style:dashed}
.cp-as-card[data-state=warn]{border-color:light-dark(#e7d0a8,#5c492d)}
.cp-as-row{display:flex;align-items:center;gap:10px;min-width:0}
.cp-as-main{flex:1;min-width:0;display:flex;align-items:center;gap:10px;padding:1px 0;background:none;text-align:left;border-radius:8px}
.cp-as-main:disabled{opacity:1;cursor:default}
.cp-as-main:not(:disabled):hover .cp-as-name-line strong{color:var(--cp-accent)}
.cp-as-mark{width:32px;height:32px;flex:none;border-radius:8px;display:grid;place-items:center;font-size:11px;font-weight:700;letter-spacing:-.02em;background:var(--cp-soft);color:var(--cp-muted);transition:background .15s,color .15s}
.cp-as-mark[data-active=true]{background:var(--cp-tint);color:var(--cp-accent)}
.cp-as-mark[data-active=true][data-agent=claude]{background:light-dark(#ffefe5,#422e25);color:light-dark(#ae5524,#ffb78e)}
.cp-as-mark[data-active=true][data-agent=grok]{background:light-dark(#eceef3,#2d323e);color:light-dark(#242938,#dbe1ee)}
.cp-as-mark[data-active=true][data-agent=agy]{background:light-dark(#e7f0ff,#223552);color:light-dark(#2a63c4,#8ab7ff)}
.cp-as-mark[data-active=true][data-agent=opencode]{background:light-dark(#e6f6f0,#1f3b31);color:light-dark(#157359,#71d8b6)}
.cp-as-mark[data-active=true][data-agent=gemini]{background:light-dark(#f0ebff,#31274a);color:light-dark(#6742c4,#bfa8ff)}
.cp-as-mark[data-active=true][data-agent=pi]{background:light-dark(#fff3e0,#40311d);color:light-dark(#a35c14,#ffc478)}
.cp-as-meta{flex:1;min-width:0;display:grid;gap:2px}
.cp-as-name-line{display:flex;align-items:center;gap:7px;min-width:0}
.cp-as-name-line strong{font-size:13.5px;font-weight:600;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:color .15s}
.cp-as-card[data-state=disabled] .cp-as-name-line strong,.cp-as-card[data-state=missing] .cp-as-name-line strong{color:var(--cp-muted);font-weight:550}
.cp-as-default-badge{flex:none;font-size:11px;font-weight:600;line-height:1;padding:3px 7px;border-radius:999px;background:var(--cp-tint);color:var(--cp-accent)}
.cp-as-status-line{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--cp-muted);line-height:1.35;min-width:0}
.cp-as-status-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-as-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--cp-muted);opacity:.55}
.cp-as-dot[data-status=ready]{background:var(--cp-green);opacity:1}
.cp-as-card[data-state=disabled] .cp-as-dot[data-status=ready]{opacity:.45}
.cp-as-dot[data-status=warn]{background:var(--cp-warn);opacity:1}
.cp-as-actions{display:flex;align-items:center;gap:8px;flex:none}
.cp-root .cp-as-default-btn{background:var(--cp-bg);border:1px solid var(--cp-line);border-radius:7px;padding:3px 9px;font-size:12px;line-height:1.45;font-weight:500;color:var(--cp-muted);white-space:nowrap;transition:background .15s,color .15s,border-color .15s}
.cp-root .cp-as-default-btn:hover{background:var(--cp-tint);border-color:color-mix(in srgb,var(--cp-accent) 40%,var(--cp-line));color:var(--cp-accent)}
.cp-root .cp-as-default-btn:focus-visible{border-color:var(--cp-accent);color:var(--cp-accent)}
.cp-as-install-btn{padding:5px 12px}
.cp-as-tag{font-size:11px;color:var(--cp-muted);background:var(--cp-soft);padding:3px 8px;border-radius:999px;white-space:nowrap}
.cp-switch{position:relative;width:36px;height:20px;padding:2px;border-radius:999px;flex:none;background:light-dark(#cfd5df,#3e4552);transition:background .16s ease;display:inline-flex;align-items:center}
.cp-switch[aria-checked=true]{background:light-dark(#4256cb,#6d83f2)}
.cp-switch:hover:not(:disabled){filter:brightness(.95)}
.cp-switch:disabled{opacity:.55;cursor:progress}
.cp-switch-thumb{width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px #00000028;transition:transform .16s cubic-bezier(.2,.8,.2,1)}
.cp-switch[aria-checked=true] .cp-switch-thumb{transform:translateX(16px)}
.cp-as-expand-btn{width:26px;height:26px;border-radius:7px}
.cp-as-chevron{transform:rotate(90deg);transition:transform .15s ease}
.cp-as-chevron.open{transform:rotate(-90deg)}
.cp-as-issue{margin:8px 0 0;padding:7px 10px;border-radius:8px;background:light-dark(#fff8eb,#33291b);color:var(--cp-warn);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.cp-as-confirm{margin-top:10px;padding:10px 12px;border-radius:9px;background:var(--cp-soft);border:1px solid var(--cp-line);display:grid;gap:10px}
.cp-as-confirm p{margin:0;font-size:12px;line-height:1.55;color:var(--cp-fg)}
.cp-as-confirm-actions{display:flex;justify-content:flex-end;gap:8px}
.cp-as-drawer{margin-top:10px;padding-top:10px;border-top:1px solid var(--cp-line);display:grid;gap:10px}
.cp-as-detail-block{display:grid;gap:4px}
.cp-as-detail-label{font-size:11px;font-weight:600;color:var(--cp-muted)}
.cp-as-detail-hint{font-size:11.5px;color:var(--cp-muted);line-height:1.45}
.cp-as-code-row{display:flex;align-items:center;gap:8px;padding:6px 8px 6px 10px;border-radius:8px;background:var(--cp-side);border:1px solid var(--cp-line)}
.cp-as-card[data-state=disabled] .cp-as-code-row{background:var(--cp-bg)}
.cp-as-code-row code{flex:1;min-width:0;font:11.5px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--cp-fg);overflow-wrap:anywhere;user-select:all}
.cp-root .cp-as-copy-btn{flex:none;padding:3px 9px;border-radius:6px;background:var(--cp-bg);border:1px solid var(--cp-line);font-size:11.5px;line-height:1.45;font-weight:500;color:var(--cp-fg);white-space:nowrap}
.cp-root .cp-as-copy-btn:hover{background:var(--cp-hover)}
.cp-as-prefs{display:grid;gap:12px}
.cp-as-pref-group{border:1px solid var(--cp-line);border-radius:12px;background:var(--cp-bg);overflow:hidden}
.cp-as-pref-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 14px}
.cp-as-pref-row+.cp-as-pref-row,.cp-account-row+.cp-account-row{border-top:1px solid var(--cp-line)}
.cp-account-main{gap:9px}
.cp-account-avatar{display:grid;place-items:center;width:28px;height:28px;flex:none;border-radius:8px;background:var(--cp-account-bg,var(--cp-soft));color:var(--cp-account-fg,var(--cp-muted));font-size:12px;font-weight:650}
.cp-account-main .cp-as-pref-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-account-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex:none}
.cp-root .cp-account-color,.cp-root .cp-account-actions .cp-btn{width:auto;min-height:28px;padding:3px 7px;font-size:11px;white-space:nowrap}
.cp-account-confirm{padding:0 14px 12px;font-size:12px;color:var(--cp-muted)}
.cp-account-confirm p{margin:0 0 8px}
.cp-agent-account-add{padding:0;flex-wrap:nowrap}
.cp-agent-account-add input{flex:1;min-width:0}
.cp-agent-account-add button{flex:none}
.cp-agent-account-instructions{padding:10px}
.cp-as-pref-copy{flex:1;min-width:0;display:grid;gap:2px}
.cp-as-pref-copy strong,.cp-dialog.cp-agent-settings .cp-as-pref-copy .cp-as-pref-title{display:block;margin:0;font-size:13px;font-weight:550;color:var(--cp-fg);line-height:1.4}
.cp-as-pref-copy small{font-size:12px;color:var(--cp-muted);line-height:1.45}
.cp-dialog.cp-agent-settings .cp-as-select{width:auto;min-width:148px;max-width:210px;min-height:32px;padding:5px 10px;font-size:12.5px!important}
.cp-as-footnote{margin:2px 2px 0;font-size:11.5px;color:var(--cp-muted)}
@media(max-width:520px){
  .cp-agent-settings>header{padding:14px 16px 8px}
  .cp-as-tabs{padding:0 16px}
  .cp-as-body{padding:12px 16px 16px}
  .cp-as-toolbar{flex-wrap:wrap;gap:8px}
  .cp-as-card{padding:9px 10px}
  .cp-as-actions{gap:6px}
  .cp-as-default-btn{padding:4px 6px;font-size:11.5px}
  .cp-as-pref-row{flex-wrap:wrap;gap:10px}
}
`;
