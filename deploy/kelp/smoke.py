"""Read-only HTTP checks; run on the host with its private GBrain env file."""

import argparse
import json
from pathlib import Path
import re
import urllib.error
import urllib.parse
import urllib.request


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--public-url", help="Canonical origin when using a local probe URL")
    parser.add_argument("--env-file", type=Path, required=True)
    parser.add_argument("--version", default="0.60.654.0")
    parser.add_argument("--access", action="store_true", help="Include existing Cloudflare service credentials")
    args = parser.parse_args()
    values = dict(
        line.split("=", 1) for line in args.env_file.read_text().splitlines()
        if "=" in line and not line.lstrip().startswith("#")
    )
    origin = (args.public_url or args.url).rstrip("/")
    access = ({
        "CF-Access-Client-Id": values["CF_ACCESS_CLIENT_ID"],
        "CF-Access-Client-Secret": values["CF_ACCESS_CLIENT_SECRET"],
    } if args.access else {})

    def request(path, body=None, headers=None):
        response = urllib.request.urlopen(urllib.request.Request(
            args.url.rstrip("/") + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"User-Agent": "gbrain-upgrade-check/1.0", **access,
                     **({"Content-Type": "application/json"} if body is not None else {}),
                     **(headers or {})},
        ), timeout=60)
        return response.status, response.headers, response.read().decode()

    _, _, body = request("/health")
    assert json.loads(body)["version"] == args.version
    _, _, html = request("/")
    assert 'id="root"' in html
    assets = re.findall(r'(?:src|href)="(/admin/[^\"]+)"', html)
    assert assets
    cloudflare_button = False
    explorer_menu = False
    for asset in assets:
        status, _, asset_body = request(asset)
        assert status == 200
        cloudflare_button |= 'Continue with Cloudflare' in asset_body
        explorer_menu |= 'Markdown explorer' in asset_body
    assert cloudflare_button, 'SPA is missing the Cloudflare sign-in button'
    assert explorer_menu, 'SPA is missing the Markdown explorer navigation'
    _, _, discovery = request('/.well-known/gbrain')
    assert json.loads(discovery)['endpoint'] == origin + "/mcp"
    print("Health, root redirect, SPA, assets and discovery: passed")

    try:
        request('/admin/access-login', {}, {
            'Origin': origin,
            'Cf-Access-Authenticated-User-Email': values.get("GBRAIN_CF_OWNER_EMAIL", "owner@example.invalid"),
        })
        raise AssertionError('Cloudflare service credentials or an email header granted ownership')
    except urllib.error.HTTPError as error:
        assert error.code == 401
    print("Cloudflare owner login refuses service credentials and email headers: passed")

    try:
        request("/admin/api/stats")
        raise AssertionError("Owner API accepted an unauthenticated request")
    except urllib.error.HTTPError as error:
        assert error.code == 401
    _, headers, _ = request("/admin/login", {"token": values["GBRAIN_ADMIN_BOOTSTRAP_TOKEN"]})
    cookie = headers["Set-Cookie"].split(";", 1)[0]
    assert request("/admin/api/stats", headers={"Cookie": cookie})[0] == 200
    print("Owner API denial and authenticated login: passed")

    try:
        request('/admin/api/explorer/catalog')
        raise AssertionError('Explorer accepted a request without an owner session')
    except urllib.error.HTTPError as error:
        assert error.code == 401
    _, _, raw_catalog = request('/admin/api/explorer/catalog', headers={'Cookie': cookie})
    catalog = json.loads(raw_catalog)
    assert re.fullmatch(r'[a-f0-9]{64}', catalog['csrf'])
    ids = {node['id'] for node in catalog['nodes']}
    assert all(edge['source'] in ids and edge['target'] in ids and edge['type'] for edge in catalog['links'])
    if catalog['nodes']:
        node = catalog['nodes'][0]
        query = urllib.parse.urlencode({'sourceId': node['sourceId'], 'slug': node['slug']})
        _, _, raw_document = request('/admin/api/explorer/page?' + query, headers={'Cookie': cookie})
        document = json.loads(raw_document)
        assert document['revision'] and document['content'].startswith('---\n')
    print(f"Owner-only explorer, {len(ids)} documents, typed graph and Markdown read: passed")

    native = {"Accept": "application/json, text/event-stream",
              "Authorization": "Bearer " + values["GBRAIN_HERMES_TOKEN"]}

    def rpc(number, method, params=None):
        body = {"jsonrpc": "2.0", "id": number, "method": method}
        if params is not None:
            body["params"] = params
        _, headers, raw = request("/mcp", body, native)
        if headers.get("Mcp-Session-Id"):
            native["Mcp-Session-Id"] = headers["Mcp-Session-Id"]
        if raw.startswith(("event:", "data:")):
            raw = next(line[5:].strip() for line in raw.splitlines() if line.startswith("data:"))
        result = json.loads(raw)
        assert "error" not in result, method + " failed"
        return result

    rpc(1, "initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                          "clientInfo": {"name": "upgrade-check", "version": "1"}})
    assert rpc(2, "tools/list")["result"]["tools"]
    result = rpc(3, "tools/call", {"name": "search", "arguments": {"query": "gbrain", "limit": 3}})
    assert not result["result"].get("isError")
    print("Existing MCP token, tool catalog and keyword search: passed")


if __name__ == "__main__":
    main()
