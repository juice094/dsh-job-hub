// DSH Forge Code Review (ReviewPage) aligned design system for job-hub: theme tokens only.

export const CSS = `
.jhub-root{container:jhub / inline-size;height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px;overflow:hidden}
.jhub-root *{box-sizing:border-box}
.jhub-root button:focus-visible,.jhub-root input:focus-visible,.jhub-root select:focus-visible,.jhub-root textarea:focus-visible,.jhub-root a:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.jhub-topbar{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:9px 16px;border-bottom:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);min-height:50px}
.jhub-brand{display:inline-flex;align-items:center;gap:8px;font-size:15px;font-weight:600;letter-spacing:.01em;white-space:nowrap}
.jhub-brandGlyph{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:var(--dsw-radius-sm,6px);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary)}
.jhub-kpiStrip{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:6px}
.jhub-kpi{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l1);font-size:12px;color:var(--dsw-alias-label-secondary);cursor:default}
.jhub-kpi-click{cursor:pointer}
.jhub-kpi-click:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.jhub-kpi b{color:var(--dsw-alias-label-primary);font-weight:600}
.jhub-spacer{flex:1;min-width:4px}
.jhub-topActions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.jhub-nav{flex:none;display:flex;align-items:center;gap:2px;padding:0 12px;border-bottom:.5px solid var(--dsw-alias-border-l1);overflow-x:auto;background:var(--dsw-alias-bg-base);scrollbar-width:thin}
.jhub-navbtn{display:inline-flex;align-items:center;gap:6px;background:none;border:0;border-bottom:2px solid transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;padding:9px 11px 8px;cursor:pointer;white-space:nowrap}
.jhub-navbtn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.jhub-navbtn[data-active=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600}
.jhub-navCount{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:9px;font-size:11px;line-height:18px;font-weight:500;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.jhub-navCount[data-hot=true]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);color:var(--dsw-alias-state-business-primary)}
.jhub-subnav{display:flex;align-items:center;gap:2px;border-bottom:.5px solid var(--dsw-alias-border-l1);margin:0 0 14px;overflow-x:auto}
.jhub-tab{display:inline-flex;align-items:center;gap:6px;background:none;border:0;border-bottom:2px solid transparent;color:var(--dsw-alias-label-secondary);font:inherit;padding:7px 12px;cursor:pointer;white-space:nowrap}
.jhub-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.jhub-tab[data-active=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600}
.jhub-tabs{display:flex;gap:2px;border-bottom:.5px solid var(--dsw-alias-border-l1);margin:0;padding:0;overflow-x:auto}
.jhub-body{flex:1;min-height:0;overflow-y:auto;padding:18px 22px 32px}
.jhub-pageInner{max-width:1120px;margin:0 auto}
.jhub-scroll{overflow-x:auto}
.jhub-workspace{flex:1;min-height:0;display:grid;grid-template-columns:minmax(290px,336px) minmax(0,1fr)}
.jhub-workspace-nolist{grid-template-columns:minmax(0,1fr)}
.jhub-workspace-nolist>.jhub-list{display:none}
.jhub-list{border-right:.5px solid var(--dsw-alias-border-l3);min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base)}
.jhub-listHeader{display:flex;align-items:center;gap:4px;padding:10px 12px 6px 14px}
.jhub-listTitle{flex:1;margin:0;font-size:14px;font-weight:600;line-height:20px;min-width:0}
.jhub-search{position:relative;padding:0 12px 8px}
.jhub-searchLead{position:absolute;left:21px;top:7px;pointer-events:none;color:var(--dsw-alias-label-tertiary);display:inline-flex}
.jhub-searchClear{position:absolute;right:16px;top:4px;width:22px;min-width:22px;height:22px;min-height:22px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.jhub-searchClear:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.jhub-quickRow{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr) auto;gap:6px;padding:0 12px 8px;align-items:center}
.jhub-quickRow .jhub-select{width:100%}
.jhub-filterToggle{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;font-size:12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.jhub-filterToggle:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.jhub-filterToggle[data-active=true]{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent)}
.jhub-filterCount{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:8px;font-size:10.5px;font-weight:600;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-color,#fff)}
.jhub-chevronOpen{transform:rotate(180deg)}
.jhub-filterPanel{margin:0 0 6px;padding:8px 12px;background:var(--dsw-alias-bg-layer-1);border-top:.5px solid var(--dsw-alias-border-l1);border-bottom:.5px solid var(--dsw-alias-border-l1)}
.jhub-filterField{display:grid;grid-template-columns:58px minmax(0,1fr);align-items:center;gap:6px;margin-bottom:6px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.jhub-filterField:last-child{margin-bottom:0}
.jhub-filterField .jhub-select,.jhub-filterField .jhub-input{width:100%}
.jhub-chipBar{display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:0 12px 6px}
.jhub-filterChip{display:inline-flex;align-items:center;gap:2px;max-width:100%;padding:1px 3px 1px 8px;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 11%,transparent);color:var(--dsw-alias-state-business-primary);font-size:11px;line-height:17px;border:0;min-width:0}
.jhub-filterChipText{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:210px}
.jhub-filterChipX{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer;flex:none}
.jhub-filterChipX:hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 20%,transparent)}
.jhub-compareBar{display:flex;align-items:center;gap:6px;margin:0 12px 6px;padding:5px 8px;border-radius:var(--dsw-radius-sm,6px);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent);border:.5px solid color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent);font-size:12px}
.jhub-filterRow{padding:0 12px 8px;display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.jhub-listBody{flex:1;min-height:0;padding:0 8px 12px;overflow-y:auto;overscroll-behavior:contain}
.jhub-sectionHeader{display:flex;align-items:center;gap:6px;width:100%;padding:6px 8px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;text-align:left}
.jhub-sectionHeader:hover{background:var(--dsw-alias-interactive-bg-hover)}
.jhub-sectionTitle{font-weight:600}
.jhub-sectionCount{color:var(--dsw-alias-label-tertiary);font-weight:400}
.jhub-item{display:flex;gap:6px;width:100%;padding:8px 9px;border-radius:var(--dsw-radius-sm,6px);cursor:pointer;margin:1px 0;background:transparent;border:0;text-align:left;color:inherit;font:inherit;align-items:flex-start}
.jhub-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.jhub-item[aria-current=true]{background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.jhub-itemFav{width:22px;min-width:22px;height:22px;min-height:22px;padding:0;margin-top:0}
.jhub-itemText{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.jhub-itemTitle{font-weight:500;font-size:12.5px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere;line-height:18px}
.jhub-item[aria-current=true] .jhub-itemTitle{font-weight:600}
.jhub-itemMeta{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:17px;display:flex;flex-wrap:nowrap;align-items:center;column-gap:6px;min-width:0}
.jhub-itemMetaWrap{flex-wrap:wrap;row-gap:2px}
.jhub-ellipsis{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.jhub-itemScore{flex:none;margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:11.5px;white-space:nowrap}
.jhub-listFooter{padding:8px 12px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:11.5px}
.jhub-itemPreview{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.jhub-salary{color:var(--dsw-alias-state-business-primary);font-weight:600}
.jhub-detail{min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.jhub-detailHead{flex:none;padding:14px 20px 0;border-bottom:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.jhub-detailBody{flex:1;min-height:0;overflow-y:auto;padding:18px 22px 32px}
.jhub-detailInner{max-width:1060px;margin:0 auto}
.jhub-breadcrumb{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);font-size:12px;flex-wrap:wrap;min-width:0}
.jhub-titleRow{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:4px}
.jhub-jobTitle{font-size:16px;font-weight:600;color:var(--dsw-alias-label-primary);text-decoration:none;overflow-wrap:anywhere}
.jhub-jobTitle:hover{color:var(--dsw-alias-link)}
.jhub-placeholder{height:100%;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;color:var(--dsw-alias-label-secondary)}
.jhub-emptyCard{padding:28px 20px;text-align:center;color:var(--dsw-alias-label-secondary);border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,10px);margin-top:8px}
.jhub-card{background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-layer-1));border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg,10px);padding:14px 16px;margin-bottom:14px;min-width:0}
.jhub-cardHead{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px}
.jhub-cardTitle{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary)}
.jhub-subcard{background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm,6px);padding:10px 12px;margin-top:8px;min-width:0}
.jhub-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.jhub-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.jhub-grid4{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:12px}
.jhub-metric{background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-layer-1));border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg,10px);padding:12px 14px}
.jhub-metricLabel{font-size:12px;color:var(--dsw-alias-label-secondary);margin-bottom:4px}
.jhub-metricVal{font-size:21px;font-weight:600;line-height:28px;letter-spacing:-.01em}
.jhub-btn{border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-sm,6px);min-height:28px;padding:3px 10px;cursor:pointer;font:inherit;font-size:12px;line-height:20px;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap;text-decoration:none;transition:background .12s ease,border-color .12s ease}
.jhub-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.jhub-btn:disabled{opacity:.48;cursor:not-allowed}
.jhub-btn-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));border-color:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-on-color,#fff);font-weight:500}
.jhub-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));filter:brightness(1.04)}
.jhub-btn-ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.jhub-btn-ghost:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.jhub-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,var(--dsw-alias-border-l2))}
.jhub-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
.jhub-btn-solid-danger{background:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);color:#fff;font-weight:600}
.jhub-iconbtn{width:28px;min-width:28px;height:28px;padding:0;justify-content:center;background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.jhub-iconbtn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.jhub-iconbtn[data-active=true]{color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-hover)}
.jhub-input,.jhub-select,.jhub-ta{border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-sm,6px);padding:5px 9px;font:inherit;font-size:12px;line-height:19px;min-width:0}
.jhub-input,.jhub-select{height:28px}
.jhub-input::placeholder,.jhub-ta::placeholder{color:var(--dsw-alias-label-tertiary)}
.jhub-ta{width:100%;min-height:72px;resize:vertical;line-height:19px}
.jhub-mono{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:12px}
.jhub-badge{display:inline-flex;align-items:center;gap:4px;border-radius:10px;padding:0 8px;font-size:11px;line-height:20px;background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);white-space:nowrap;font-weight:400}
.jhub-badge-ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent);color:var(--dsw-alias-state-success-primary);border-color:transparent}
.jhub-badge-warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);color:var(--dsw-alias-state-warn-primary);border-color:transparent}
.jhub-badge-err{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 11%,transparent);color:var(--dsw-alias-state-error-primary);border-color:transparent}
.jhub-badge-brand{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 11%,transparent);color:var(--dsw-alias-state-business-primary);border-color:transparent}
.jhub-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:none}
.jhub-dot-ok{background:var(--dsw-alias-state-success-primary)}
.jhub-dot-warn{background:var(--dsw-alias-state-warn-primary)}
.jhub-dot-err{background:var(--dsw-alias-state-error-primary)}
.jhub-ok{color:var(--dsw-alias-state-success-primary)}
.jhub-warn{color:var(--dsw-alias-state-warn-primary)}
.jhub-err{color:var(--dsw-alias-state-error-primary)}
.jhub-muted{color:var(--dsw-alias-label-secondary);font-size:12px}
.jhub-tertiary{color:var(--dsw-alias-label-tertiary);font-size:11.5px}
.jhub-link{color:var(--dsw-alias-link,var(--dsw-alias-brand-primary));text-decoration:none}
.jhub-link:hover{text-decoration:underline}
.jhub-nowrap{white-space:nowrap}
.jhub-miniTrack{display:inline-block;width:52px;height:5px;border-radius:3px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;vertical-align:middle;margin-left:6px}
.jhub-miniFill{display:block;height:100%;border-radius:3px;background:var(--dsw-alias-state-success-primary)}
.jhub-scoreTrack{display:block;height:6px;border-radius:4px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;margin-top:6px;max-width:160px}
.jhub-scoreFill{display:block;height:100%;border-radius:4px;background:var(--dsw-alias-state-business-primary);transition:width .25s ease}
.jhub-hitPill{display:inline-flex;align-items:center;justify-content:center;width:24px;height:22px;border-radius:6px;font-size:12px;font-weight:600;line-height:20px}
.jhub-hitYes{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}
.jhub-hitMiss{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 15%,transparent);color:var(--dsw-alias-state-warn-primary)}
.jhub-hitBonus{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary)}
.jhub-weightBar{height:12px;border-radius:5px;overflow:hidden;display:flex;background:var(--dsw-alias-bg-layer-2);margin:12px 0 8px}
.jhub-weightSeg{height:100%;transition:width .15s ease}
.jhub-weightLegend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.jhub-legendSwatch{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px;vertical-align:middle}
.jhub-banner{display:flex;align-items:flex-start;gap:8px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);border-left:3px solid var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary);border-radius:var(--dsw-radius-sm,6px);padding:8px 12px;margin:10px 16px 0;font-size:12.5px;line-height:19px}
.jhub-banner-err{border-left-color:var(--dsw-alias-state-error-primary)}
.jhub-banner-err .jhub-bannerText{color:var(--dsw-alias-state-error-primary)}
.jhub-banner-info .jhub-bannerText{flex:1;min-width:0;white-space:pre-wrap;word-break:break-word}
.jhub-bannerText{flex:1;min-width:0;word-break:break-word}
.jhub-table{width:100%;border-collapse:collapse;font-size:12px}
.jhub-table th,.jhub-table td{border-bottom:.5px solid var(--dsw-alias-border-l1);padding:8px 10px;text-align:left;vertical-align:top}
.jhub-table th{color:var(--dsw-alias-label-secondary);font-weight:600;background:var(--dsw-alias-bg-layer-1);white-space:nowrap}
.jhub-tag{display:inline-block;border-radius:4px;padding:0 6px;margin:1px 4px 1px 0;font-size:11px;line-height:19px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.jhub-barTrack{height:12px;background:var(--dsw-alias-bg-layer-2);border-radius:4px;overflow:hidden;display:flex;margin:4px 0 8px 0}
.jhub-barFill{height:100%;flex:0 0 auto;transition:width .3s ease}
.jhub-barRow{margin-bottom:8px}
.jhub-barLabel{display:flex;justify-content:space-between;gap:12px;font-size:12px;color:var(--dsw-alias-label-secondary);margin-bottom:3px}
.jhub-kv{display:grid;grid-template-columns:136px minmax(0,1fr);gap:9px 12px;align-items:center;margin-top:8px}
.jhub-pre{white-space:pre-wrap;word-break:break-word;font:inherit;font-size:12.5px;line-height:20px;margin:8px 0 0}
.jhub-monoPre{white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:19px;margin:0}
.jhub-img{max-width:480px;width:100%;border-radius:var(--dsw-radius-sm,6px);border:.5px solid var(--dsw-alias-border-l2);margin-top:8px;display:block}
.jhub-shotThumb{width:220px;max-width:100%;border-radius:var(--dsw-radius-sm,6px);border:.5px solid var(--dsw-alias-border-l2);display:block}
.jhub-check{display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary)}
.jhub-root input[type="checkbox"],.jhub-root input[type="radio"]{accent-color:var(--dsw-alias-brand-primary)}

/* Chat bubbles */
.jhub-chatStream{display:flex;flex-direction:column;gap:10px;margin-top:10px}
.jhub-bubble{max-width:min(680px,88%);padding:9px 12px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);align-self:flex-start}
.jhub-bubble-out{align-self:flex-end;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 9%,var(--dsw-alias-bg-layer-1));border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent)}
.jhub-bubble-system{align-self:center;max-width:90%;background:transparent;border-style:dashed;color:var(--dsw-alias-label-secondary);font-size:12px;padding:4px 10px}
.jhub-bubbleMeta{display:flex;flex-wrap:wrap;gap:8px;font-size:11px;color:var(--dsw-alias-label-tertiary);margin-bottom:4px}
.jhub-bubbleBody{white-space:pre-wrap;word-break:break-word;line-height:19px}

/* Repo tree (ChangedFiles.module.css inspired) */
.jhub-repoGrid{flex:1;min-height:0;display:grid;grid-template-columns:minmax(240px,290px) minmax(0,1fr)}
.jhub-treePane{border-right:.5px solid var(--dsw-alias-border-l3);display:flex;flex-direction:column;min-height:0;min-width:0}
.jhub-treeBody{flex:1;min-height:0;overflow-y:auto;padding:0 6px 12px}
.jhub-treeRow{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:100%;min-width:0;min-height:29px;padding:4px 8px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer}
.jhub-treeRow:hover{background:var(--dsw-alias-interactive-bg-hover)}
.jhub-treeRow[aria-current=true]{background:var(--dsw-alias-interactive-bg-hover)}
.jhub-treeName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jhub-gitBadge{flex:none;min-width:20px;padding:0 4px;border-radius:4px;text-align:center;font-size:11px;line-height:17px;font-weight:600}
.jhub-gitM{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 13%,transparent);color:var(--dsw-alias-state-warn-primary)}
.jhub-gitNew{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 13%,transparent);color:var(--dsw-alias-state-success-primary)}
.jhub-gitDel{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 13%,transparent);color:var(--dsw-alias-state-error-primary)}
.jhub-chevron{transition:transform 120ms ease}
.jhub-chevron-closed{transform:rotate(-90deg)}
.jhub-diff{border:0;background:var(--dsw-alias-bg-layer-1);margin:0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:19px;overflow-x:auto}
.jhub-diffLine{display:flex;min-width:max-content;padding-right:12px}
.jhub-diffNo{width:48px;flex:none;text-align:right;padding-right:12px;color:var(--dsw-alias-label-tertiary);user-select:none}
.jhub-diff-add{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.jhub-diff-del{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.jhub-diff-hunk{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-state-business-primary)}
.jhub-pdfFrame{width:100%;height:72vh;min-height:480px;border:0;background:var(--dsw-alias-bg-document-preview,var(--dsw-alias-bg-layer-1))}

/* Markdown preview */
.jhub-md{line-height:1.65;font-size:13px;overflow-wrap:anywhere}
.jhub-mdH1{font-size:19px;margin:12px 0 10px;line-height:1.35}
.jhub-mdH2{font-size:16px;margin:20px 0 8px;padding-bottom:5px;border-bottom:.5px solid var(--dsw-alias-border-l1);line-height:1.4}
.jhub-mdH3{font-size:14px;margin:14px 0 6px;line-height:1.4}
.jhub-mdP{margin:7px 0}
.jhub-mdList{margin:6px 0;padding-left:22px}
.jhub-mdList li{margin:3px 0}
.jhub-mdQuote{margin:10px 0;padding:8px 12px;border-left:3px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border-radius:0 6px 6px 0}
.jhub-mdPre{background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-2));border:.5px solid var(--dsw-alias-border-l1);border-radius:6px;padding:10px 12px;overflow-x:auto;font-size:12px;line-height:19px}
.jhub-inlineCode{background:var(--dsw-alias-markdown-inline-code,var(--dsw-alias-bg-layer-2));border-radius:4px;padding:1px 5px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px}
.jhub-mdHr{border:0;border-top:.5px solid var(--dsw-alias-border-l1);margin:16px 0}
.jhub-mdTableWrap{margin:10px 0}
.jhub-fmStrip{display:flex;flex-wrap:wrap;gap:6px;padding-bottom:8px;margin-bottom:6px;border-bottom:.5px solid var(--dsw-alias-border-l1)}

/* Modal */
.jhub-modalBackdrop{position:fixed;inset:0;background:rgba(0,0,0,.36);z-index:1000;display:flex;align-items:center;justify-content:center;padding:20px}
.jhub-modal{width:min(760px,100%);max-height:88vh;display:flex;flex-direction:column;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,12px);box-shadow:0 18px 50px rgba(0,0,0,.22);overflow:hidden}
.jhub-modalHead{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:.5px solid var(--dsw-alias-border-l1)}
.jhub-modalBody{flex:1;min-height:0;overflow-y:auto;padding:16px 18px}
.jhub-modalFoot{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;padding:12px 18px;border-top:.5px solid var(--dsw-alias-border-l1)}
.jhub-fieldLabel{display:block;font-size:12px;color:var(--dsw-alias-label-secondary);margin-bottom:5px}
.jhub-fieldGroup{margin-bottom:12px;min-width:0}
.jhub-stepList{margin:8px 0 0;padding-left:20px;line-height:1.7}
.jhub-stepList li{margin:4px 0}
.jhub-codeBox{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;line-height:17px;background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-1));border:.5px solid var(--dsw-alias-border-l1);border-radius:6px;padding:10px 12px;white-space:pre-wrap;word-break:break-word}
.jhub-toastStack{position:fixed;right:18px;bottom:18px;z-index:1200;display:flex;flex-direction:column;gap:8px;width:min(520px,calc(100vw - 36px));pointer-events:none}
.jhub-toastStack .jhub-banner{margin:0;pointer-events:auto;box-shadow:0 8px 28px rgba(0,0,0,.16);background:var(--dsw-alias-bg-overlay)}

@container jhub (max-width:880px){
  .jhub-workspace{grid-template-columns:minmax(0,1fr)}
  .jhub-workspace[data-selected=true] .jhub-list{display:none}
  .jhub-workspace[data-selected=false] .jhub-detail{display:none}
  .jhub-repoGrid{grid-template-columns:minmax(0,1fr)}
  .jhub-repoGrid[data-selected=true] .jhub-treePane{display:none}
  .jhub-repoGrid[data-selected=false] .jhub-detail{display:none}
  .jhub-mobileOnly{display:inline-flex!important}
  .jhub-kpiStrip{display:none}
}
.jhub-mobileOnly{display:none}
@container jhub (max-width:640px){
  .jhub-body,.jhub-detailBody{padding:12px 12px 24px}
  .jhub-detailHead{padding:10px 12px 0}
  .jhub-grid2{grid-template-columns:minmax(0,1fr)}
  .jhub-kv{grid-template-columns:minmax(0,1fr);gap:4px}
  .jhub-bubble{max-width:96%}
}
`
