// FeverDream site — tiny zero-dependency progressive enhancement.
(function () {
  'use strict';

  // Mobile nav toggle
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.addEventListener('click', function (e) {
      if (e.target && e.target.tagName === 'A') {
        nav.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // OS detection: highlight the matching download row and primary link.
  function detectOS() {
    var ua = (navigator.userAgent || '').toLowerCase();
    var platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    platform = String(platform).toLowerCase();
    var arch = '';
    if (/arm64|aarch64/.test(ua) || /arm/.test(platform)) arch = 'arm64';
    if (/mac/.test(platform) || /mac os x|macintosh/.test(ua)) return { os: 'mac', arch: arch || 'arm64' };
    if (/win/.test(platform) || /windows/.test(ua)) return { os: 'windows', arch: arch || 'x64' };
    if (/linux|x11/.test(platform) || /linux|x11/.test(ua)) return { os: 'linux', arch: arch || 'x64' };
    return { os: 'mac', arch: 'arm64' };
  }

  var rows = document.querySelectorAll('[data-os-row]');
  if (rows.length) {
    var det = detectOS();
    rows.forEach(function (row) {
      var os = row.getAttribute('data-os-row');
      var isMatch = os === det.os;
      row.classList.toggle('recommended', isMatch);
      var links = row.querySelectorAll('a[data-arch]');
      links.forEach(function (a) {
        var aArch = a.getAttribute('data-arch');
        a.classList.toggle('primary', isMatch && aArch === det.arch);
      });
      var badge = row.querySelector('.rec-badge');
      if (badge) badge.classList.toggle('hidden', !isMatch);
    });
    var map = {
      'darwin-arm64': 'mac-arm64', 'darwin-x64': 'mac-x64',
      'win32-x64': 'windows-x64', 'win32-arm64': 'windows-arm64',
      'linux-x64': 'linux-x64', 'linux-arm64': 'linux-arm64'
    };
    var key = det.os === 'mac' ? 'darwin' : det.os === 'windows' ? 'win32' : 'linux';
    var id = map[key + '-' + det.arch] || map[key + '-x64'];
    var names = {
      'mac-arm64': 'macOS · Apple Silicon', 'mac-x64': 'macOS · Intel',
      'windows-x64': 'Windows · x64', 'windows-arm64': 'Windows · ARM64',
      'linux-x64': 'Linux · x64', 'linux-arm64': 'Linux · ARM64'
    };
    document.querySelectorAll('[data-auto-download]').forEach(function (auto) {
      var el = auto.querySelector('[data-auto-label]');
      if (el && id) el.textContent = names[id] || 'Download';
      if (id) auto.setAttribute('data-detected', id);
      auto.addEventListener('click', function (e) {
        var target = id && document.querySelector('a[data-dl="' + id + '"]');
        if (target) { e.preventDefault(); window.location.href = target.href; }
      });
    });
  }

  // Footer year
  var y = document.querySelector('[data-year]');
  if (y) y.textContent = String(new Date().getFullYear());
})();
