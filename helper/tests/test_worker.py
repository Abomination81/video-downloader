import json
import uuid
import pytest

from video_downloader import store
from video_downloader.media import probe
from video_downloader.models import Start
from video_downloader.worker import run_job


def request(url):
    return Start(id="test", type="start", requestId=str(uuid.uuid4()), title="Test video", sources=[{"url": url, "kind": "manifest", "headers": {}}])


@pytest.mark.parametrize("manifest", ["master.m3u8", "dash/manifest.mpd", "encrypted/index.m3u8"])
def test_stream_download_chooses_highest_rendition_and_publishes_clean_mp4(isolated_app, media_server, manifest):
    payload = request(media_server + "/" + manifest)
    job, _ = store.create(payload.requestId, payload.title)
    run_job(payload, job)
    result = store.get(job)
    assert result["state"] == "done", result
    download_dir = json.loads((isolated_app / "config.json").read_text())["download_dir"]
    from pathlib import Path
    target = Path(download_dir) / result["filename"]
    info = probe(target)
    assert info["streams"][0]["width"] == 320
    assert info["streams"][0]["height"] == 180
    assert info["streams"][0]["codec_name"] == "h264"
    assert len([s for s in info["streams"] if s["codec_type"] == "audio"]) == 1
    assert not info["chapters"]
    assert not list((isolated_app / "work").glob("*/*"))
    database = (isolated_app / "state/jobs.sqlite3").read_bytes()
    assert b"127.0.0.1" not in database


def test_selected_entry_on_multi_video_page(isolated_app, media_server):
    payload = request(media_server + "/multiple.html")
    payload.sources[0].kind = "page"
    payload.sources[0].entryIndex = 2
    job, _ = store.create(payload.requestId, payload.title)
    run_job(payload, job)
    result = store.get(job)
    assert result["state"] == "done", result
    from pathlib import Path
    output = Path(json.loads((isolated_app / "config.json").read_text())["download_dir"]) / result["filename"]
    assert probe(output)["streams"][0]["width"] == 320


def test_idempotency_and_cancellation_state(isolated_app):
    key = str(uuid.uuid4())
    first, created = store.create(key, "Video")
    second, duplicate = store.create(key, "Video")
    assert first == second and created and not duplicate
    store.update(first, state="cancelled")
    assert store.get(first)["state"] == "cancelled"


def test_browser_transport_retry_after_a_fingerprint_header_refusal(isolated_app, media_server):
    payload = request(media_server + "/fingerprinted.mp4")
    payload.sources[0].kind = "file"
    job, _ = store.create(payload.requestId, payload.title)
    run_job(payload, job)
    assert store.get(job)["state"] == "done", store.get(job)


def test_expired_media_link_falls_back_to_fresh_page_extraction(isolated_app, media_server):
    from video_downloader.models import Source
    payload = request(media_server + "/expired.mp4?signature=old")
    payload.sources[0].kind = "file"
    payload.sources.append(Source(url=media_server + "/single.html", kind="page"))
    job, _ = store.create(payload.requestId, payload.title)
    run_job(payload, job)
    assert store.get(job)["state"] == "done", store.get(job)


@pytest.mark.parametrize('url,reason', [
    ('https://x.com/example/status/1234', 'Unable to download JSON metadata: HTTP Error 404: Not Found'),
    ('https://www.youtube.com/watch?v=example', 'Requested format is not available'),
])
def test_failed_session_can_recover_a_public_video(isolated_app, media_server, monkeypatch, url, reason):
    import yt_dlp
    from video_downloader.models import Cookie

    original = yt_dlp.YoutubeDL.extract_info
    attempts = []

    def extract(client, address, *args, **kwargs):
        if address == url:
            attempts.append(bool(list(client.cookiejar)))
            if attempts[-1]:
                raise yt_dlp.utils.DownloadError(reason)
            assert 'Referer' not in client.params['http_headers']
            address = media_server + '/source.mp4'
        return original(client, address, *args, **kwargs)

    monkeypatch.setattr(yt_dlp.YoutubeDL, 'extract_info', extract)
    payload = request(url)
    payload.sources[0].kind = 'page'
    payload.sources[0].headers = {'Referer': 'https://example.org/original'}
    payload.cookies = [Cookie(name='fixture', value='test', domain='example.org', path='/',
                              secure=True, httpOnly=True, hostOnly=True)]
    job, _ = store.create(payload.requestId, payload.title)
    run_job(payload, job)
    assert attempts == [True, False]
    assert store.get(job)['state'] == 'done'


def test_extraction_errors_distinguish_page_and_stream_without_recording_urls():
    from video_downloader.models import Source
    from video_downloader.worker import classify_download_error, retry_public_extraction

    page = Source(url='https://x.com/example/status/1403401', kind='page')
    stream = Source(url='https://example.org/video.mp4', kind='file')
    message = 'HTTP Error 404: Not Found for ' + page.url
    assert classify_download_error(message, page).code == 'page_unavailable'
    assert classify_download_error(message, stream).code == 'source_expired'
    assert page.url not in classify_download_error(message, page).message
    assert not retry_public_extraction(page, 'Private post. ' + message)
    assert not retry_public_extraction(stream, message)
    assert not retry_public_extraction(Source(url='https://x.com.example.org/user/status/1', kind='page'), message)


@pytest.mark.parametrize('changed', [False, True])
def test_expired_stream_refreshes_once_and_stays_on_the_same_video(isolated_app, media_server, monkeypatch, changed):
    import yt_dlp

    payload = request(media_server + '/single.html')
    payload.sources[0].kind = 'page'
    original = yt_dlp.YoutubeDL.process_info
    extract = yt_dlp.YoutubeDL.extract_info
    attempts = []

    def lookup(client, url, *args, **kwargs):
        info = extract(client, url, *args, **kwargs)
        if url == payload.sources[0].url:
            attempts.append(url)
            if changed and len(attempts) > 1:
                info['id'] = 'different'
        return info

    def transfer(client, info):
        if len(attempts) == 1:
            raise yt_dlp.utils.DownloadError('HTTP Error 410: Gone')
        return original(client, info)

    monkeypatch.setattr(yt_dlp.YoutubeDL, 'extract_info', lookup)
    monkeypatch.setattr(yt_dlp.YoutubeDL, 'process_info', transfer)
    job, _ = store.create(payload.requestId, payload.title)
    run_job(payload, job)
    assert attempts == [payload.sources[0].url] * 2
    result = store.get(job)
    if changed:
        assert result['state'] == 'error' and result['detail'] == 'source_changed'
    else:
        assert result['state'] == 'done', result
