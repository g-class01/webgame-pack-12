/**
 * Universal Offline Poki SDK & Sitelock Immunizer v2.3
 */
(function() {
    'use strict';
    window.open = function() { return null; };
    window.NOSW = true;

    // Sitelock immunizer in atob only (DO NOT override window.eval so Emscripten direct eval works!)
    var origAtob = window.atob;
    window.atob = function(str) {
        if (typeof str === 'string' && (str.indexOf('aHR0cHM6Ly9wb2tpLmNvbS9zaXRlbG9jaw') !== -1 || str.indexOf('sitelock') !== -1)) {
            return 'javascript:void(0)';
        }
        return origAtob.apply(this, arguments);
    };

    var BLOCKED = /(cloud\.unity3d\.com|google-analytics|googletagmanager|doubleclick|googlesyndication|imasdk\.googleapis\.com|ads\.poki\.com|devs-api\.poki\.com|geo\.poki\.io|a\.poki\.com|poki\.com\/sitelock|po\.ki\/sitelock|wgplayer\.com|nitrome\.com\/ajax|gameanalytics\.com|games\.playtouch\.net\/games-config|tbg95\.github\.io|unblocked66\.games|leveldata\.poki\.io|bytebrew\.io|cloudflareinsights\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|\/main\.min\.js)/i;
    function isBlocked(u) { return typeof u === 'string' && BLOCKED.test(u); }

    // Intercept dynamic <script> injections (ads, trackers, /main.min.js, /poki-sdk.js)
    var origCreate = Document.prototype.createElement;
    function patchScriptNode(node) {
        if (!node || node.tagName !== 'SCRIPT') return false;
        var s = node.getAttribute('src') || node.src || '';
        if (!s) return false;
        if (/\/poki-sdk\.js(\?|$)/i.test(s) && !s.startsWith('http://127.0.0.1') && !s.startsWith('http://localhost')) {
            node.src = 'poki-sdk.js';
            return false;
        }
        if (isBlocked(s)) {
            setTimeout(function() {
                try { if (typeof node.onload === 'function') node.onload(); } catch(e) {}
            }, 0);
            return true;
        }
        return false;
    }
    var origAppend = Node.prototype.appendChild;
    Node.prototype.appendChild = function(node) {
        if (patchScriptNode(node)) return node;
        return origAppend.apply(this, arguments);
    };
    var origInsert = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function(node, ref) {
        if (patchScriptNode(node)) return node;
        return origInsert.apply(this, arguments);
    };

    var origXhrOpen = XMLHttpRequest.prototype.open;
    var origXhrSend = XMLHttpRequest.prototype.send;
    var origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.open = function(method, url) {
        var u = String(url || '');
        this._blocked = isBlocked(u);
        if (this._blocked) return;
        if (u.startsWith('/') && !u.startsWith('//')) {
            u = '.' + u;
        }
        return origXhrOpen.apply(this, [method, u].concat(Array.prototype.slice.call(arguments, 2)));
    };
    XMLHttpRequest.prototype.setRequestHeader = function() {
        if (this._blocked) return;
        return origSetHeader.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function() {
        if (this._blocked) {
            try {
                Object.defineProperty(this, 'readyState', { value: 4 });
                Object.defineProperty(this, 'status', { value: 200 });
                Object.defineProperty(this, 'responseText', { value: '{}' });
                Object.defineProperty(this, 'response', { value: '{}' });
                if (typeof this.onreadystatechange === 'function') this.onreadystatechange();
                if (typeof this.onload === 'function') this.onload();
            } catch (e) {}
            return;
        }
        return origXhrSend.apply(this, arguments);
    };

    if (window.fetch) {
        var origFetch = window.fetch;
        window.fetch = function(input, init) {
            var u = typeof input === 'string' ? input : (input && input.url) || '';
            if (isBlocked(u)) {
                return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
            }
            if (typeof input === 'string' && input.startsWith('/') && !input.startsWith('//')) {
                input = '.' + input;
            }
            return init !== undefined ? origFetch.call(this, input, init) : origFetch.call(this, input);
        };
    }

    if (navigator.sendBeacon) {
        var origBeacon = navigator.sendBeacon.bind(navigator);
        navigator.sendBeacon = function(u) {
            if (isBlocked(String(u || ''))) return true;
            return origBeacon.apply(navigator, arguments);
        };
    }

    // Unity Poki Bridge
    var bridgeName = null;
    window.initPokiBridge = function(e) {
        bridgeName = e;
        function sendReady() {
            var g = window.unityInstance || window.unityGame || window.gameInstance;
            if (g && typeof g.SendMessage === 'function') {
                try { g.SendMessage(e, "ready"); } catch (err) {}
            } else {
                setTimeout(sendReady, 50);
            }
        }
        sendReady();
    };
    window.commercialBreak = function(fn) {
        var g = window.unityInstance || window.unityGame || window.gameInstance;
        if (g && bridgeName && typeof g.SendMessage === 'function') {
            try { g.SendMessage(bridgeName, "commercialBreakCompleted"); } catch (e) {}
        }
        if (typeof fn === 'function') { try { fn(true); } catch (e) {} }
        return Promise.resolve(true);
    };
    window.rewardedBreak = function(fn) {
        var g = window.unityInstance || window.unityGame || window.gameInstance;
        if (g && bridgeName && typeof g.SendMessage === 'function') {
            try { g.SendMessage(bridgeName, "rewardedBreakCompleted", "true"); } catch (e) {}
        }
        if (typeof fn === 'function') { try { fn(true); } catch (e) {} }
        return Promise.resolve(true);
    };
    window.shareableURL = function() {
        var g = window.unityInstance || window.unityGame || window.gameInstance;
        if (g && bridgeName && typeof g.SendMessage === 'function') {
            try { g.SendMessage(bridgeName, "shareableURLResolved", window.location.href); } catch (e) {}
        }
    };
    window.getUser = function() {
        var g = window.unityInstance || window.unityGame || window.gameInstance;
        if (g && bridgeName && typeof g.SendMessage === 'function') {
            try { g.SendMessage(bridgeName, "getUserResolved", "{}"); } catch (e) {}
        }
    };
    window.getToken = function() {
        var g = window.unityInstance || window.unityGame || window.gameInstance;
        if (g && bridgeName && typeof g.SendMessage === 'function') {
            try { g.SendMessage(bridgeName, "getTokenResolved", ""); } catch (e) {}
        }
    };
    window.login = function() {
        var g = window.unityInstance || window.unityGame || window.gameInstance;
        if (g && bridgeName && typeof g.SendMessage === 'function') {
            try { g.SendMessage(bridgeName, "loginResolved"); } catch (e) {}
        }
    };

    var basePoki = {
        init: function() { return Promise.resolve(true); },
        initWithVideoHB: function() { return Promise.resolve(true); },
        customEvent: function() {},
        commercialBreak: function() { return Promise.resolve(); },
        rewardedBreak: function() { return Promise.resolve(true); },
        displayAd: function() {},
        destroyAd: function() {},
        getLeaderboard: function() { return Promise.resolve([]); },
        getLanguage: function() { return (navigator.language || 'en').substring(0, 2); },
        getURLParam: function() { return ''; },
        gameplayStart: function() {},
        gameplayStop: function() {},
        gameLoadingStart: function() {},
        gameLoadingFinished: function() {},
        gameLoadingProgress: function() {},
        happyTime: function() {},
        isAdBlocked: function() { return false; },
        setDebug: function() {},
        captureError: function() {},
        logError: function() {},
        roundEnd: function() {},
        roundStart: function() {},
        movePill: function() {},
        openExternalLink: function() {},
        login: function() { return Promise.resolve(); },
        getUser: function() { return Promise.resolve(null); },
        getToken: function() { return Promise.resolve(""); },
        measure: function() {},
        shareableURL: function() { return Promise.resolve(window.location.href); }
    };
    window.PokiSDK = new Proxy(basePoki, {
        get: function(target, prop) {
            if (prop in target) return target[prop];
            return function() { return Promise.resolve(); };
        }
    });
    window.pokiSDK = window.PokiSDK;

    // GameDistribution SDK mock (for Fireboy & Watergirl 6, etc.)
    window.gdsdk = new Proxy({
        showAd: function() { return Promise.resolve(); },
        preloadAd: function() { return Promise.resolve(); },
        showBanner: function() { return Promise.resolve(); },
        cancelAd: function() {},
        openConsole: function() {}
    }, {
        get: function(t, p) { return (p in t) ? t[p] : function() { return Promise.resolve(); }; }
    });

    // GameAnalytics & gtag stubs
    window.ga = window.ga || function() {};
    window.gtag = window.gtag || function() {};
    window.GameAnalytics = window.GameAnalytics || new Proxy({}, {
        get: function() { return function() {}; }
    });
})();
