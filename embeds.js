// Optional music from YouTube or Spotify, played through the platform's own embed.
// Nothing is bundled and nothing plays until the user turns it on.

export function parseMusicLink(raw) {
  const url = (raw || '').trim();
  if (!url) return { error: 'empty' };

  // spotify:track:ID / spotify:playlist:ID
  let m = url.match(/^spotify:(track|playlist|album|episode):([A-Za-z0-9]+)$/);
  if (m) return { kind: 'spotify', type: m[1], id: m[2] };

  let u;
  try { u = new URL(url); } catch (e) { return { error: 'unrecognised' }; }
  const host = u.hostname.replace(/^www\./, '');

  if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    if (id) return { kind: 'youtube', videoId: id, listId: u.searchParams.get('list') || null };
    return { error: 'unrecognised' };
  }

  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    const list = u.searchParams.get('list');
    const v = u.searchParams.get('v');
    if (v) return { kind: 'youtube', videoId: v, listId: list };
    if (list) return { kind: 'youtube', videoId: null, listId: list };
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'embed' && parts[1]) return { kind: 'youtube', videoId: parts[1], listId: list };
    return { error: 'unrecognised' };
  }

  if (host === 'open.spotify.com' || host === 'play.spotify.com') {
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'intl-xx' || /^intl-/.test(parts[0])) parts.shift();
    const type = parts[0];
    const id = parts[1];
    if (['track', 'playlist', 'album', 'episode', 'artist'].includes(type) && id) {
      return { kind: 'spotify', type, id };
    }
    return { error: 'unrecognised' };
  }

  return { error: 'unrecognised' };
}

export class MusicPlayer {
  constructor(container) {
    this.container = container;
    this.yt = null;
    this.ytReady = false;
    this.pending = null;
    this.playing = false;
    this.volume = 0.5;
    this.kind = null;
    this.frame = null;
    this._apiLoading = false;
  }

  _loadApi(cb) {
    if (window.YT && window.YT.Player) { cb(); return; }
    this.pendingApi = cb;
    if (this._apiLoading) return;
    this._apiLoading = true;
    window.onYouTubeIframeAPIReady = () => {
      this._apiLoading = false;
      if (this.pendingApi) this.pendingApi();
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  }

  // target: parsed link. Returns true when it started loading.
  load(target) {
    this.clear();
    this.kind = target.kind;
    if (target.kind === 'youtube') {
      const holder = document.createElement('div');
      holder.className = 'yt-holder';
      this.container.appendChild(holder);
      this._loadApi(() => {
        const opts = {
          height: '100%', width: '100%',
          playerVars: { autoplay: 0, controls: 1, modestbranding: 1, rel: 0, playsinline: 1 }
        };
        if (target.videoId) opts.videoId = target.videoId;
        else opts.playerVars.list = target.listId;
        if (target.listId && target.videoId) opts.playerVars.list = target.listId;
        this.yt = new YT.Player(holder, Object.assign(opts, {
          events: {
            onReady: () => {
              this.ytReady = true;
              this.yt.setVolume(Math.round(this.volume * 100));
              if (this.playing) this.yt.playVideo();
            }
          }
        }));
      });
      return true;
    }
    if (target.kind === 'spotify') {
      const iframe = document.createElement('iframe');
      iframe.src = `https://open.spotify.com/embed/${target.type}/${target.id}?utm_source=generator&theme=0`;
      iframe.width = '100%';
      iframe.height = '100%';
      iframe.frameBorder = '0';
      iframe.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
      iframe.loading = 'lazy';
      iframe.title = 'Spotify';
      this.container.appendChild(iframe);
      this.frame = iframe;
      return true;
    }
    return false;
  }

  play() {
    this.playing = true;
    if (this.kind === 'youtube' && this.ytReady && this.yt && this.yt.playVideo) this.yt.playVideo();
  }

  pause() {
    this.playing = false;
    if (this.kind === 'youtube' && this.ytReady && this.yt && this.yt.pauseVideo) this.yt.pauseVideo();
  }

  setVolume(v) {
    this.volume = v;
    if (this.kind === 'youtube' && this.ytReady && this.yt && this.yt.setVolume) {
      this.yt.setVolume(Math.round(v * 100));
    }
  }

  clear() {
    this.playing = false;
    if (this.yt && this.yt.destroy) { try { this.yt.destroy(); } catch (e) {} }
    this.yt = null;
    this.ytReady = false;
    this.frame = null;
    this.container.innerHTML = '';
  }
}
