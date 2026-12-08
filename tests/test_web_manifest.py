from fastapi.testclient import TestClient

from src.app.main import app

client = TestClient(app)


def test_manifest_is_served_with_install_fields():
    response = client.get("/static/manifest.json")
    assert response.status_code == 200
    manifest = response.json()
    assert manifest["start_url"] == "/"
    assert manifest["display"] == "standalone"
    assert manifest["name"] == "Voxora - Speaking Assistant"
    assert manifest["short_name"] == "Voxora"
    sizes = {(icon["sizes"], icon["purpose"]) for icon in manifest["icons"]}
    assert {("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")} <= sizes


def test_every_manifest_icon_is_served_as_png():
    for icon in client.get("/static/manifest.json").json()["icons"]:
        response = client.get(icon["src"])
        assert response.status_code == 200, icon["src"]
        assert response.content[:8] == b"\x89PNG\r\n\x1a\n", icon["src"]


def test_page_links_the_manifest_and_apple_icon():
    html = client.get("/").text
    assert '<link rel="manifest" href="/static/manifest.json">' in html
    assert '<link rel="apple-touch-icon" href="/static/img/apple-touch-icon.png">' in html
    assert client.get("/static/img/apple-touch-icon.png").status_code == 200
