/* ==========================================================================
 *  五种形态，互相独立，各自一个开关：
 *    marquee   顶部滚动横幅（复用页面既有 .notice-banner 视觉）
 *    carousel  播放器下方轮播卡（主力位）
 *    tab       内容区新增「赞助商」标签页
 *    modal     延迟弹窗
 *    text      页脚上方纯文字位
 *
 *  日常维护只需要改下面 SPONSOR_CONFIG 里的 sponsors 数组和 layouts 开关。
 *
 * --------------------------------------------------------------------------
 *  两个必须注意的实现约束（改动前务必读）：
 *
 *  1) 本文件必须以【普通同步 script】的形式引在页面末尾那个内联 <script>
 *     的紧前面。内联脚本在 DOMContentLoaded 时会把 .tab / .tab-content 的
 *     NodeList 缓存下来；本文件注入的第 5 个标签页必须早于那次缓存，否则
 *     点击原有标签时不会关闭赞助商面板，会出现两个面板同时 active。
 *     不要改成 defer / async，也不要挪到内联脚本之后。
 *
 *  2) 所有 class / id 统一用 sp- 前缀，刻意避开 ad / ads / advert / banner
 *     等词根 —— EasyList 之类的过滤规则里有大量针对这些词根的通用隐藏规则，
 *     命中后整块内容会被浏览器插件隐藏。请勿重命名。
 * ========================================================================== */

(function () {
    'use strict';

    /* ======================================================================
     *  配置区  ——  改广告只动这里
     * ==================================================================== */
    var SPONSOR_CONFIG = {
        // 总开关：false 时页面完全不渲染任何赞助内容
        enabled: true,

        // 广告标识文字，置为 '' 则隐藏角标（建议保留，便于区分编辑内容与付费内容）
        label: '推荐',

        // 「想在这里投放广告」的联系入口
        contact: 'https://cdn.jsdmirror.com/gh/88lin/picx-images-hosting@master/weixin.jpg',
        contactText: '想在这里投放广告？联系我',

        layouts: {
            // ① 顶部滚动横幅
            marquee: {
                enabled: false,
                showLabel: false, // 是否在横幅最左边显示「推荐」角标（横幅太窄，默认不显示）
                duration: 90,     // 三家轮完一遍的秒数，越大越慢。内容无缝首尾相接，不会滚出空白
                // 用户点 × 关闭后，多久才会再出现：
                //   'session'  当前标签页内不再出现，重新访问网站就恢复（默认）
                //   'reload'   刷新页面就恢复（最激进）
                //   数字        静默的天数，例如 7
                dismiss: 'session'
            },
            // ② 播放器下方轮播卡
            carousel: {
                enabled: true,
                interval: 6000,   // 自动切换间隔（毫秒），设 0 关闭自动切换
                pauseOnHover: true,
                // 'auto'：赞助商配了 banner 就渲染整张大图，没配就渲染信息卡，两种可混用
                // 'card'：全部走信息卡，忽略 banner 配置
                mode: 'auto',
                // 整图模式的默认约束，单个 banner 可以各自覆盖
                banner: {
                    ratio: '1200 / 160',    // 图片宽高比，必须和实际图一致，否则会裁切
                    ratioMobile: '',        // 手机端换图时填它，留空表示和 ratio 一样
                    maxHeight: 180,         // 桌面端最大高度(px)
                    maxHeightMobile: 120    // 手机端最大高度(px)
                }
            },
            // ③ 「赞助商」标签页
            tab: {
                enabled: true,
                title: '推荐广告'
            },
            // ④ 延迟弹窗（默认关闭：对工具站体验伤害明显，按需临时开）
            modal: {
                enabled: false,
                delay: 10000,     // 打开页面后多久弹出（毫秒）
                dismiss: 1,       // 勾选「今日不再提示」后静默几天（同样支持 'session'）
                pick: 'random'    // 'random' 随机一家 | 'first' 固定第一家
            },
            // ⑤ 纯文字位（默认关闭：与轮播卡内容重复）
            text: {
                enabled: false
            }
        },

        // 顺序即展示顺序。每个赞助商字段：
        //   id / name / url              必填
        //   logo                         可选。不填（或图挂了）就用品牌名文字，不留空托盘
        //   tagline                       主力文案：轮播卡与横幅都用它，重要信息
        //   desc                          标签页与弹窗用的完整介绍，可再比 tagline 详一点
        //   highlights[]                  卖点小徽章，建议 2~3 条
        //   cta / accent                  按钮文字 / 品牌色（用于光晕）
        //   extra                         可选。卡内第二个链接（如 WorkBuddy 的自动签到脚本），
        //                                 渲染成一枚可点的标签，排在卖点徽章下方，形如
        //                                 { text: '自动签到脚本', url: 'https://...', icon: 'fas fa-bolt' }
        //                                 icon 可省略。为避免 <a> 套 <a>（浏览器会拆开，点击
        //                                 行为不可预期），卡片改由一层透明的覆盖式链接承接
        //                                 整卡点击，见 sp-hit 相关代码与样式。
        //   internal                      自家招商位填 true，链接不再打 sponsored 标记
        //   banner                        可选。配了就在轮播卡里渲染整张大图，见下方示例
        //
        // logo 建议用「深色字 + 透明底 / 浅底」的横版图，会被放进 152×52 的白色托盘里；
        // 加载失败时自动退化成品牌名文字，不会留空白。
        // 没有现成素材时，就别勉强配 logo —— 留空会退化成居中的品牌名文字
        //
        // 整图（纯图片轮播）示例 —— 把 banner 加进任意一家即可，可以只给部分赞助商配，
        // 整图和信息卡能混在同一个轮播里；三家都配了整图，卡片就自动进满幅模式（图顶到边框）。
        //   banner: {
        //       src:         'https://.../banner-1200x160.jpg',
        //       ratio:       '1200 / 160',   // 必须和 src 的实际像素比一致，否则会裁切
        //       srcMobile:   'https://.../banner-750x260.jpg',  // 可选，手机端换一张
        //       ratioMobile: '750 / 260',    // 配了 srcMobile 且比例不同就必须填
        //       maxHeight:       180,        // 可选，桌面端最大高度(px)
        //       maxHeightMobile: 120,        // 可选，手机端最大高度(px)
        //       alt:         '双十一大促 5 折起'  // 可选，默认用品牌名
        //   }
        // 尺寸建议：桌面 1200×160（约 7.5:1），手机另配一张 750×260（约 2.9:1）。
        // 直接把桌面横条塞到 390px 的手机屏上只有 ~46px 高，字会糊，务必配 srcMobile。
        // 图片加载失败会自动退回信息卡，不会留白块。
        // 顺序即展示顺序，第一位是打开页面时轮播卡停靠的那张（当前是自家招商位）。
        sponsors: [
            {
                // 自家招商位，非付费链接：internal 为 true 时不打 sponsored 标记
                // 不配 logo / icon：托盘直接显示品牌名文字（.sp-logo-fallback 那套样式）
                id: 'promo-slot',
                name: '广告位招商',
                url: 'https://cdn.jsdmirror.com/gh/88lin/picx-images-hosting@master/weixin.jpg',
                tagline: '两个黄金广告位虚位以待：播放器下方轮播卡、推荐广告页。日均访问 2000+，按周按月都能投，素材随时换、当天上线。顶部横幅与首页弹窗可按需开启。',
                desc: '轮播卡视线必经、用户停留最久；推荐广告页可放完整介绍与卖点。按周或按月皆可，素材随时换、当天生效。日活 2000+，位置不多，先到先得。顶部横幅、首页弹窗两个位置默认关闭，需要时也能单独开启。联系我聊报价与排期。',
                highlights: ['轮播广告位', '推荐广告页', '按周起投门槛低', '日均 2000+ 曝光'],
                cta: '联系我',
                accent: '#0067f7',
                internal: true
            },
            {
                id: 'sheapi',
                name: 'SheApi',
                logo: 'https://cdn.jsdmirror.com/gh/88lin/picx-images-hosting@master/ScreenShot_2026-08-06_174058_726.webp',
                url: 'https://www.sheapi.top/sign-up?aff=MvcR',
                tagline: '可靠高效的 API 中转，覆盖 claude-opus-5.5、GPT-6.2 Astra、gpt-6.2-sol、deepseek-v4.1-flash、gpt-image-2.6。Codex 倍率补贴低至 0.06，生图每张 0.04，受邀注册送 $1。',
                desc: '是一家可靠高效的 API 中转服务提供商，主要提供 claude-opus-5.5、GPT-6.2 Astra、gpt-6.2-sol、deepseek-v4.1-flash、gpt-image-2.6 等主流模型的高稳定中转能力，Codex 倍率补贴低至 0.06，gpt-image-2.6 生图每张 0.04。受邀注册送 $1 体验金，每日签到还可领取专属免费额度。',
                highlights: ['Codex 倍率低至 0.06', 'gpt-image-2.6 每张 0.04', '受邀注册送 $1', '每日签到领额度'],
                cta: '立即体验',
                accent: '#1e88e5'
            },
            {
                id: 'workbuddy',
                name: 'WorkBuddy',
                logo: 'https://cdn.jsdmirror.com/gh/88lin/picx-images-hosting@master/workbuddy-logo.png',
                url: 'https://www.workbuddy.cn/events/invite?inviteCode=zfq2zjs0sxqt',
                tagline: '腾讯出品的全能 AI 工作台，Hy4 flash 限时免费。注册送 2000 积分、每月再赠 500，可用 MiniMax-M4、Kimi-K3.1 Pro、GLM-5.4、DeepSeek-V4.1-Flash 等模型。',
                desc: '腾讯出品的全能 AI 工作台，说出要求、开始执行任务、交付完整成果。Hy4 flash 模型限时免费使用，注册即可获取 2000 积分，每月再赠送 500 积分，可用 MiniMax-M4、Kimi-K3.1 Pro、GLM-5.4、DeepSeek-V4.1-Flash 等模型。另可配合卡内的自动签到脚本，每日积分、Buddy 旅行礼物、盲盒、任务奖励一键领取。',
                highlights: ['注册送 2000 积分', '每月再赠 500', 'Hy4 flash 限时免费', '腾讯出品'],
                cta: '免费注册',
                accent: '#4d6bff',
                // 卡内第二个链接：不占用轮播位，也不和主按钮抢点击
                extra: {
                    text: '自动签到脚本',
                    url: 'https://88lin.github.io/workbuddy-auto-signin',
                    icon: 'fas fa-bolt'
                }
            },
            {
                id: 'agentrouter',
                name: 'Agent Router',
                logo: 'https://cdn.jsdmirror.com/gh/88lin/picx-images-hosting@master/90C5FAD072EA247822CB88BB32512A41.webp',
                url: 'https://agentrouter.org/register?aff=G5Sl',
                tagline: '免费公益大模型 API 平台，支持 gemini-4-carbon、gemini-4-neon、GPT-6.2 Sol、deepseek-v4.1-flash，国内直连。注册送 $175，每日签到 $25，被邀再得 $50。',
                desc: '免费公益大模型 API 平台，支持 gemini-4-carbon、gemini-4-neon、GPT-6.2 Sol、deepseek-v4.1-flash 等主流模型，国内直连。注册送 $175（每日签到得 $25，被邀得 $50），支持 GitHub / LinuxDo 登录。',
                highlights: ['注册送 $175', '每日签到 $25', '被邀得 $50', 'GitHub / LinuxDo 登录'],
                cta: '免费领取',
                accent: '#5f4dff'
            },
            {
                id: 'anyrouter',
                name: 'Any Router',
                logo: 'https://cdn.jsdmirror.com/gh/88lin/picx-images-hosting@master/%E5%BE%AE%E4%BF%A1%E5%9B%BE%E7%89%87_20260907170036_114_2.webp',
                url: 'https://anyrouter.top/register?aff=woX5',
                tagline: '免费公益大模型 API 平台，可用 gemini-4-carbon、gemini-4-neon、gpt-6.1-sol 等顶级模型。被邀得 $50，每日签到随机额度。',
                desc: '免费公益大模型 API 平台，可用 gemini-4-carbon、gemini-4-neon、gpt-6.1-sol 等顶级模型。被邀得 $50，每日签到随机额度。',
                highlights: ['被邀得 $50', '每日签到随机额度', '免费公益', '顶级模型'],
                cta: '免费注册',
                accent: '#5f6bff'
            }
        ]
    };

    var LINK_REL = 'nofollow sponsored noopener noreferrer';
    var DAY = 86400000;

    var reduceMotion = false;
    try {
        reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { /* 老浏览器忽略 */ }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text != null) { node.textContent = text; }
        return node;
    }

    function icon(name) {
        var i = document.createElement('i');
        i.className = name;
        i.setAttribute('aria-hidden', 'true');
        return i;
    }

    function store(session) {
        try { return session ? window.sessionStorage : window.localStorage; } catch (e) { return null; }
    }

    function storeGet(key, session) {
        try { var s = store(session); return s ? s.getItem(key) : null; } catch (e) { return null; }
    }

    function storeSet(key, value, session) {
        try { var s = store(session); if (s) { s.setItem(key, value); } } catch (e) { /* 隐私模式忽略 */ }
    }

    function muted(key, dismiss) {
        if (dismiss === 'reload') { return false; }
        if (dismiss === 'session') { return storeGet(key, true) === '1'; }
        var until = parseInt(storeGet(key) || '0', 10);
        return !!until && Date.now() < until;
    }

    function mute(key, dismiss) {
        if (dismiss === 'reload') { return; }
        if (dismiss === 'session') { storeSet(key, '1', true); return; }
        storeSet(key, String(Date.now() + Math.max(0, parseFloat(dismiss) || 0) * DAY));
    }

    // #rrggbb -> rgba(r,g,b,a)，用于 logo 托盘的品牌色柔光
    function rgba(hex, alpha) {
        if (!hex || hex.charAt(0) !== '#' || (hex.length !== 7 && hex.length !== 4)) { return null; }
        var h = hex.length === 4
            ? '#' + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3]
            : hex;
        var n = parseInt(h.slice(1), 16);
        return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
    }

    // 统一的对外链接：付费链接必须带 sponsored，避免被判为售卖权重。
    function link(sponsor, className) {
        var a = el('a', className);
        a.href = sponsor.url;
        a.target = '_blank';
        a.rel = sponsor.internal ? 'noopener noreferrer' : LINK_REL;
        return a;
    }

    // 整块点击层：一张透明的绝对定位 <a> 盖在卡片内容上方。
    // 不把整张卡直接写成 <a>，是因为 WorkBuddy 这类赞助商要在卡内再挂第二个
    // 链接（自动签到脚本）；<a> 里套 <a> 会被浏览器拆开，点击落到哪一层不可预期。
    // 主按钮因此退化成 span（视觉不变），由这层负责打开主链接。
    function hitLayer(sponsor) {
        var a = link(sponsor, 'sp-hit');
        a.setAttribute('aria-label', sponsor.name);
        return a;
    }

    // 卡内第二个链接：标签样式，另开新窗口，不计入付费链接
    function extraLink(sponsor) {
        var e = sponsor.extra;
        if (!e || !e.url || !e.text) { return null; }
        var a = el('a', 'sp-extra');
        a.href = e.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        if (e.icon) { a.appendChild(icon(e.icon)); }
        a.appendChild(document.createTextNode(e.text));
        a.appendChild(icon('fas fa-arrow-up-right-from-square'));
        return a;
    }

    // logo 托盘：白底 + 品牌色柔光，加载失败（或压根没配 logo）时降级成品牌名文字
    function logoBox(sponsor, width, height) {
        var box = el('span', 'sp-logo');
        var glow = rgba(sponsor.accent, 0.5);
        if (glow) { box.style.setProperty('--sp-accent', glow); }

        // 没配 logo 就直接用文字形态，不要渲染一个空 img ——
        // src 为空字符串的 img 在部分浏览器里不发 error 事件，会留下一个白托盘。
        if (!sponsor.logo) {
            box.appendChild(el('span', 'sp-logo-fallback', sponsor.name));
            return box;
        }

        var img = document.createElement('img');
        img.src = sponsor.logo;
        img.alt = sponsor.name;
        img.width = width;
        img.height = height;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', function () {
            box.textContent = '';
            box.appendChild(el('span', 'sp-logo-fallback', sponsor.name));
        });
        box.appendChild(img);
        return box;
    }

    function chips(sponsor) {
        if (!sponsor.highlights || !sponsor.highlights.length) { return null; }
        var wrap = el('span', 'sp-chips');
        sponsor.highlights.forEach(function (text) {
            wrap.appendChild(el('em', null, text));
        });
        return wrap;
    }

    function ctaBox(sponsor, tag) {
        var node = el(tag || 'span', 'sp-cta');
        if (sponsor.accent) { node.style.setProperty('--sp-cta-accent', sponsor.accent); }
        node.appendChild(document.createTextNode(sponsor.cta || '了解更多'));
        node.appendChild(icon('fas fa-arrow-right'));
        return node;
    }

    function bannerSpec(sponsor, carouselConf) {
        var b = sponsor.banner;
        if (!b || !b.src) { return null; }
        var g = carouselConf.banner || {};

        function ar(ratio) {
            var parts = String(ratio).split('/');
            var w = parseFloat(parts[0]);
            var h = parseFloat(parts[1] || '1');
            return (w > 0 && h > 0) ? (w / h) : 7.5;
        }

        var ratio = b.ratio || g.ratio || '1200 / 160';
        var ratioM = b.ratioMobile || g.ratioMobile || ratio;
        return {
            src: b.src,
            srcMobile: b.srcMobile || '',
            alt: b.alt || sponsor.name,
            ratio: ratio,
            ratioMobile: ratioM,
            ar: ar(ratio),
            arMobile: ar(ratioM),
            maxHeight: b.maxHeight || g.maxHeight || 180,
            maxHeightMobile: b.maxHeightMobile || g.maxHeightMobile || 120
        };
    }

    function tagBox(labelIcon) {
        if (!SPONSOR_CONFIG.label) { return null; }
        var tag = el('span', 'sp-tag');
        tag.appendChild(icon(labelIcon || 'fas fa-bullhorn'));
        tag.appendChild(document.createTextNode(SPONSOR_CONFIG.label));
        return tag;
    }

    function renderMarquee(list, container) {
        var conf = SPONSOR_CONFIG.layouts.marquee;
        var KEY = 'vip_sp_marquee_until';
        if (!conf.enabled || muted(KEY, conf.dismiss)) { return; }

        var strip = el('div', 'sp-strip');
        strip.id = 'sp-strip';
        strip.setAttribute('role', 'complementary');
        strip.setAttribute('aria-label', '赞助商');

        if (conf.showLabel) {
            var tag = tagBox();
            if (tag) { strip.appendChild(tag); }
        }

        var content = el('div', 'notice-content');
        var text = el('div', 'notice-text');

        function appendCopy(clone) {
            list.forEach(function (sponsor) {
                var item = el('span', 'sp-strip-item');

                var name = link(sponsor, 'sp-strip-name');
                name.textContent = sponsor.name;
                item.appendChild(name);

                item.appendChild(el('span', 'sp-strip-desc', sponsor.tagline));

                var go = link(sponsor, 'sp-strip-go');
                go.textContent = sponsor.cta || '了解更多';
                item.appendChild(go);

                if (clone) {
                    item.setAttribute('aria-hidden', 'true');
                    name.tabIndex = -1;
                    go.tabIndex = -1;
                }

                text.appendChild(item);
                text.appendChild(el('span', 'sp-strip-sep', '·'));
            });
        }

        appendCopy(false);
        // 不滚动时不需要副本，末尾那个分隔符也得去掉
        if (reduceMotion) { text.removeChild(text.lastChild); }

        content.appendChild(text);
        strip.appendChild(content);

        var close = el('button', 'notice-close');
        close.type = 'button';
        close.setAttribute('aria-label', '关闭赞助提示');
        close.appendChild(icon('fas fa-times'));
        close.addEventListener('click', function () {
            strip.style.display = 'none';
            mute(KEY, conf.dismiss);
        });
        strip.appendChild(close);

        container.insertBefore(strip, container.firstChild);

        if (!reduceMotion) {
            var copyW = text.getBoundingClientRect().width;
            var viewW = content.getBoundingClientRect().width;
            var copies = 2;
            if (copyW > 0) {
                copies = Math.max(2, Math.ceil(viewW / copyW) + 1);
            }
            for (var c = 1; c < copies; c++) { appendCopy(true); }
            text.style.setProperty('--sp-marquee-shift', (-100 / copies) + '%');
            if (conf.duration) { text.style.animationDuration = conf.duration + 's'; }

            content.addEventListener('scroll', function () {
                if (content.scrollLeft) { content.scrollLeft = 0; }
            });
        }
    }

    function renderCarousel(list, container) {
        var conf = SPONSOR_CONFIG.layouts.carousel;
        if (!conf.enabled) { return; }

        var anchor = container.querySelector('.player-container');
        if (!anchor) { return; }

        var card = el('section', 'sp-card');
        card.id = 'sp-card';
        card.setAttribute('role', 'complementary');
        card.setAttribute('aria-label', '赞助商');

        var tag = tagBox();
        if (tag) { card.appendChild(tag); }

        var inner = el('div', 'sp-card-inner');
        var track = el('div', 'sp-track');
        var slides = [];

        // 信息卡形态：logo + 品牌名 + 一句话 + 卖点徽章 + 按钮
        function fillAsCard(slide, sponsor) {
            slide.appendChild(logoBox(sponsor, 152, 52));
            var body = el('span', 'sp-body');
            body.appendChild(el('span', 'sp-name', sponsor.name));
            body.appendChild(el('span', 'sp-tagline', sponsor.tagline));
            var chip = chips(sponsor);
            // 第二入口与卖点徽章同排：桌面端一行放得下，就不额外占一行
            var extra = extraLink(sponsor);
            if (chip || extra) {
                var meta = el('span', 'sp-chips-row');
                if (chip) { meta.appendChild(chip); }
                if (extra) {
                    meta.appendChild(extra);
                    slide.classList.add('sp-slide--extra');
                }
                body.appendChild(meta);
            }
            slide.appendChild(body);
            slide.appendChild(ctaBox(sponsor));
        }

        // 整图形态：一张 banner 铺满，点击整块跳转
        function fillAsBanner(slide, sponsor, spec, eager) {
            slide.classList.add('sp-slide--img');
            var frame = el('span', 'sp-media');
            frame.style.setProperty('--sp-media-ratio', spec.ratio);
            frame.style.setProperty('--sp-media-ratio-m', spec.ratioMobile);
            frame.style.setProperty('--sp-media-ar', String(spec.ar));
            frame.style.setProperty('--sp-media-ar-m', String(spec.arMobile));
            frame.style.setProperty('--sp-media-max-h', spec.maxHeight + 'px');
            frame.style.setProperty('--sp-media-max-h-m', spec.maxHeightMobile + 'px');

            var img = document.createElement('img');
            img.src = spec.src;
            img.alt = spec.alt;
            img.loading = eager ? 'eager' : 'lazy';
            img.decoding = 'async';

            // 图挂了就退回信息卡，不留白块
            img.addEventListener('error', function () {
                slide.textContent = '';
                slide.classList.remove('sp-slide--img');
                fillAsCard(slide, sponsor);
                slide.insertBefore(hitLayer(sponsor), slide.firstChild);
                syncCardMode();
            });

            if (spec.srcMobile) {
                var pic = document.createElement('picture');
                var alt = document.createElement('source');
                alt.media = '(max-width: 768px)';
                alt.srcset = spec.srcMobile;
                pic.appendChild(alt);
                pic.appendChild(img);
                frame.appendChild(pic);
            } else {
                frame.appendChild(img);
            }
            slide.appendChild(frame);
        }

        // 三张图都是整图时，卡片进入满幅模式：去掉内边距和白色内衬，图片顶到边
        function syncCardMode() {
            var imgs = 0;
            slides.forEach(function (s) {
                if (s.classList.contains('sp-slide--img')) { imgs++; }
            });
            card.classList.toggle('sp-card--img', imgs > 0 && imgs === slides.length);
        }

        // 切换一张 slide 的可见 / 可交互状态。可交互性要落到卡内的链接上：
        // slide 现在是 div，光凭 div 的 tabIndex 拦不住里面的 <a> 被 Tab 聚焦。
        function setActive(slide, on) {
            slide.classList.toggle('is-active', on);
            slide.setAttribute('aria-hidden', on ? 'false' : 'true');
            var links = slide.querySelectorAll('a');
            for (var i = 0; i < links.length; i++) {
                links[i].tabIndex = on ? 0 : -1;
            }
        }

        list.forEach(function (sponsor, i) {
            var slide = el('div', 'sp-slide');
            if (sponsor.accent) {
                var glow = rgba(sponsor.accent, 0.5);
                if (glow) { slide.style.setProperty('--sp-accent', glow); }
            }

            var spec = conf.mode === 'card' ? null : bannerSpec(sponsor, conf);
            if (spec) {
                fillAsBanner(slide, sponsor, spec, i === 0);
            } else {
                fillAsCard(slide, sponsor);
            }
            // 点击层放在最前面：z-index 保证它盖住内容，而 DOM 顺序保证 Tab 先到
            // 主链接、再到卡内的第二入口，读屏和键盘的顺序都是先主后次
            slide.insertBefore(hitLayer(sponsor), slide.firstChild);
            setActive(slide, i === 0);

            track.appendChild(slide);
            slides.push(slide);
        });

        syncCardMode();
        inner.appendChild(track);
        card.appendChild(inner);

        var index = 0;
        var timer = null;
        var paused = false;
        var dots = null;

        function show(next) {
            index = (next + slides.length) % slides.length;
            slides.forEach(function (slide, i) {
                setActive(slide, i === index);
            });
            if (dots) {
                dots.forEach(function (dot, i) {
                    dot.setAttribute('aria-selected', i === index ? 'true' : 'false');
                });
            }
        }

        function stop() {
            if (timer) { window.clearInterval(timer); timer = null; }
        }

        function start() {
            stop();
            if (reduceMotion || slides.length < 2 || !conf.interval) { return; }
            timer = window.setInterval(function () {
                if (!paused && !document.hidden) { show(index + 1); }
            }, conf.interval);
        }

        if (slides.length > 1) {
            var controls = el('div', 'sp-controls');

            function navButton(className, label, step, iconName) {
                var btn = el('button', 'sp-nav ' + className);
                btn.type = 'button';
                btn.setAttribute('aria-label', label);
                btn.appendChild(icon(iconName));
                btn.addEventListener('click', function () {
                    show(index + step);
                    start();
                });
                return btn;
            }

            controls.appendChild(navButton('sp-prev', '上一个赞助商', -1, 'fas fa-chevron-left'));

            var dotWrap = el('div', 'sp-dots');
            dotWrap.setAttribute('role', 'tablist');
            dotWrap.setAttribute('aria-label', '赞助商切换');
            dots = list.map(function (sponsor, i) {
                var dot = el('button');
                dot.type = 'button';
                dot.setAttribute('role', 'tab');
                dot.setAttribute('aria-label', '查看 ' + sponsor.name);
                dot.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
                dot.addEventListener('click', function () {
                    show(i);
                    start();
                });
                dotWrap.appendChild(dot);
                return dot;
            });
            controls.appendChild(dotWrap);

            controls.appendChild(navButton('sp-next', '下一个赞助商', 1, 'fas fa-chevron-right'));
            card.appendChild(controls);

            // 悬停 / 聚焦时暂停
            if (conf.pauseOnHover) {
                card.addEventListener('mouseenter', function () { paused = true; });
                card.addEventListener('mouseleave', function () { paused = false; });
                card.addEventListener('focusin', function () { paused = true; });
                card.addEventListener('focusout', function () { paused = false; });
            }

            // 移动端左右滑动
            var startX = null;
            card.addEventListener('touchstart', function (e) {
                startX = e.touches && e.touches.length ? e.touches[0].clientX : null;
            }, { passive: true });
            card.addEventListener('touchend', function (e) {
                if (startX == null) { return; }
                var endX = e.changedTouches && e.changedTouches.length ? e.changedTouches[0].clientX : startX;
                var delta = endX - startX;
                if (Math.abs(delta) > 40) {
                    show(index + (delta < 0 ? 1 : -1));
                    start();
                }
                startX = null;
            }, { passive: true });

            document.addEventListener('visibilitychange', function () {
                if (document.hidden) { stop(); } else { start(); }
            });
        }

        anchor.insertAdjacentElement('afterend', card);
        show(0);
        start();
    }

    function renderTab(list, container) {
        var conf = SPONSOR_CONFIG.layouts.tab;
        if (!conf.enabled) { return; }

        var tabBar = container.querySelector('.content-tabs');
        var panels = container.querySelectorAll('.tab-content');
        if (!tabBar || !panels.length) { return; }

        var tabButton = el('div', 'tab', conf.title);
        tabButton.setAttribute('data-tab', 'partners');
        tabBar.appendChild(tabButton);

        var panel = el('div', 'tab-content');
        panel.id = 'partners-content';

        var wrap = el('div', 'sp-list');

        var head = el('div', 'sp-list-head');
        var title = el('h3');
        title.appendChild(icon('fas fa-heart'));
        title.appendChild(document.createTextNode(conf.title));
        head.appendChild(title);
        head.appendChild(el('p', null, '本站免费运营，感谢以下赞助商支持'));
        wrap.appendChild(head);

        list.forEach(function (sponsor) {
            var row = el('div', 'sp-row');
            if (sponsor.accent) { row.style.setProperty('--sp-accent', sponsor.accent); }

            row.appendChild(logoBox(sponsor, 152, 52));

            var body = el('div', 'sp-row-body');
            var name = el('div', 'sp-row-name', sponsor.name);
            body.appendChild(name);
            body.appendChild(el('div', 'sp-row-desc', sponsor.desc));
            var chip = chips(sponsor);
            var extra = extraLink(sponsor);
            if (chip || extra) {
                var meta = el('div', 'sp-chips-row');
                if (chip) { meta.appendChild(chip); }
                if (extra) { meta.appendChild(extra); }
                body.appendChild(meta);
            }
            row.appendChild(body);

            row.appendChild(ctaBox(sponsor, 'div'));

            // 同轮播卡：整行由一个覆盖链接承接点击，主按钮只是视觉元素。
            // 同样放在最前面，保证 Tab 先到主链接再到第二入口。
            row.insertBefore(hitLayer(sponsor), row.firstChild);
            wrap.appendChild(row);
        });

        if (SPONSOR_CONFIG.contact) {
            var invite = el('a', 'sp-invite');
            invite.href = SPONSOR_CONFIG.contact;
            invite.target = '_blank';
            invite.rel = 'noopener noreferrer';
            invite.appendChild(icon('fas fa-bullhorn'));
            invite.appendChild(document.createTextNode(SPONSOR_CONFIG.contactText || '广告合作'));
            invite.appendChild(icon('fas fa-arrow-right'));
            wrap.appendChild(invite);
        }

        panel.appendChild(wrap);
        panels[panels.length - 1].insertAdjacentElement('afterend', panel);
        tabButton.addEventListener('click', function () {
            var allTabs = document.querySelectorAll('.tab');
            var allPanels = document.querySelectorAll('.tab-content');
            var i;
            for (i = 0; i < allTabs.length; i++) { allTabs[i].classList.remove('active'); }
            for (i = 0; i < allPanels.length; i++) { allPanels[i].classList.remove('active'); }
            tabButton.classList.add('active');
            panel.classList.add('active');
        });
    }

    function renderModal(list) {
        var conf = SPONSOR_CONFIG.layouts.modal;
        var KEY = 'vip_sp_modal_until';
        if (!conf.enabled || muted(KEY, conf.dismiss)) { return; }

        var sponsor = conf.pick === 'first'
            ? list[0]
            : list[Math.floor(Math.random() * list.length)];

        window.setTimeout(function () {
            var overlay = el('div', 'sp-dialog');
            overlay.id = 'sp-dialog';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-label', (SPONSOR_CONFIG.label || '赞助') + '：' + sponsor.name);

            var card = el('div', 'sp-dialog-card');

            var close = el('button', 'sp-dialog-close');
            close.type = 'button';
            close.setAttribute('aria-label', '关闭');
            close.appendChild(icon('fas fa-times'));
            card.appendChild(close);

            var tag = tagBox();
            if (tag) { card.appendChild(tag); }

            card.appendChild(logoBox(sponsor, 190, 62));
            card.appendChild(el('div', 'sp-dialog-name', sponsor.name));
            card.appendChild(el('div', 'sp-dialog-desc', sponsor.desc));
            var chip = chips(sponsor);
            if (chip) { card.appendChild(chip); }

            var cta = link(sponsor, 'sp-cta');
            cta.appendChild(document.createTextNode(sponsor.cta || '了解更多'));
            cta.appendChild(icon('fas fa-arrow-right'));
            card.appendChild(cta);

            var extra = extraLink(sponsor);
            if (extra) { card.appendChild(extra); }

            var mutedRow = el('label', 'sp-dialog-mute');
            var box = document.createElement('input');
            box.type = 'checkbox';
            mutedRow.appendChild(box);
            mutedRow.appendChild(document.createTextNode('今日不再提示'));
            card.appendChild(mutedRow);

            overlay.appendChild(card);

            function dismiss() {
                if (box.checked) { mute(KEY, conf.dismiss); }
                overlay.classList.remove('is-open');
                window.setTimeout(function () {
                    if (overlay.parentNode) { overlay.parentNode.removeChild(overlay); }
                }, 350);
                document.removeEventListener('keydown', onKey);
            }

            function onKey(e) {
                if (e.key === 'Escape' || e.keyCode === 27) { dismiss(); }
            }

            close.addEventListener('click', dismiss);
            overlay.addEventListener('click', function (e) {
                if (e.target === overlay) { dismiss(); }
            });
            cta.addEventListener('click', function () { mute(KEY, conf.dismiss); });
            document.addEventListener('keydown', onKey);

            document.body.appendChild(overlay);
            window.requestAnimationFrame(function () {
                overlay.classList.add('is-open');
                close.focus();
            });
        }, Math.max(0, conf.delay || 0));
    }

    function renderText(list, container) {
        if (!SPONSOR_CONFIG.layouts.text.enabled) { return; }

        var anchor = container.querySelector('.footer');
        if (!anchor) { return; }

        var line = el('div', 'sp-line');
        line.id = 'sp-line';          // 和 sp-strip / sp-card / sp-dialog 保持一致，方便外部定位
        line.setAttribute('role', 'complementary');
        line.setAttribute('aria-label', '赞助商');
        line.appendChild(el('span', 'sp-line-label', (SPONSOR_CONFIG.label || '赞助') + '商：'));

        list.forEach(function (sponsor, i) {
            if (i > 0) { line.appendChild(el('span', 'sp-line-sep', '·')); }
            var a = link(sponsor);
            a.textContent = sponsor.name;
            a.title = sponsor.tagline;
            line.appendChild(a);
        });

        container.insertBefore(line, anchor);
    }

    function init() {
        if (!SPONSOR_CONFIG.enabled) { return; }

        var list = (SPONSOR_CONFIG.sponsors || []).filter(function (s) {
            return s && s.name && s.url;
        });
        if (!list.length) { return; }

        var container = document.querySelector('.container');
        if (!container) { return; }

        renderMarquee(list, container);
        renderCarousel(list, container);
        renderTab(list, container);
        renderText(list, container);
        renderModal(list);
    }

    if (document.querySelector('.container')) {
        init();
    } else {
        document.addEventListener('DOMContentLoaded', init);
    }
})();
