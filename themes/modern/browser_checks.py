"""Optional Playwright checks against a real, isolated modern repository."""

import os
import re
from threading import Thread
from wsgiref.simple_server import make_server

import pytest
from playwright.sync_api import expect, sync_playwright

from pypiserver import app


@pytest.fixture(scope="module")
def repository(tmp_path_factory):
    root = tmp_path_factory.mktemp("modern")
    for i in range(1001):
        (root / f"long_company_processing_library_{i:04}-1.0.zip").touch()
    for i in range(1, 42):
        (root / f"demo-{i}.zip").write_bytes(b"archive")
    (root / "demo-41.zip.yanked").write_text("missing dependency")
    for i in range(60):
        (root / f"demo-40-cp311-abi3-linux_{i}.whl").touch()
    wheel = root / "demo-40-cp313-cp313t-musllinux_1_2_x86_64.whl"
    wheel.touch()
    os.utime(wheel, (1704125045, 1704125045))  # 2024-01-01 16:04:05 UTC
    (root / "demo-1.0-3-py3-none-any.whl").touch()
    (root / "company-1.0.zip").touch()
    (root / "old-2.0.zip").touch()
    (root / "old-1.0-3-py3-none-any.whl").touch()
    (root / "old-1.0-3-py3-none-any.whl.yanked").write_text("withdrawn")
    (root / "mixed-1.0.zip").touch()
    (root / "mixed-1.0-3-py3-none-any.whl").touch()
    (root / "mixed-1.0-3-py3-none-any.whl.yanked").touch()
    (root / "mixed-1.0.post4.zip").touch()
    (root / "post-1.0.post3.zip").touch()
    (root / "post-1.0-3-py3-none-any.whl").touch()
    (root / "signed-1.zip.asc").touch()
    application = app(
        roots=[root],
        theme="modern",
        backend_arg="cached-dir",
        disable_fallback=True,
    )
    with make_server("127.0.0.1", 0, application) as server:
        thread = Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()
            application._pypiserver_config.backend.backend.cache_manager.close()


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as playwright:
        with playwright.chromium.launch(
            executable_path=os.getenv("TEST_CHROME")
        ) as chromium:
            yield chromium


@pytest.fixture
def page(browser, repository):
    with browser.new_context(
        base_url=repository,
        locale="en",
        timezone_id="Asia/Shanghai",
        reduced_motion="reduce",
        permissions=["clipboard-read", "clipboard-write"],
    ) as context:
        tab = context.new_page()
        errors = []
        tab.on("pageerror", lambda error: errors.append(str(error)))
        tab.on(
            "console",
            lambda msg: (
                errors.append(msg.text) if msg.type == "error" else None
            ),
        )
        yield tab
        assert not errors


def test_directory_navigation(page):
    requests = []
    page.on("request", lambda req: requests.append(req.url.split("/")[-1]))
    page.goto("/simple/")
    expect(page.locator("tbody .badge-ver")).to_have_count(100)
    assert "projects.json" not in requests
    assert any("limit=100" in path for path in requests)
    search = page.locator(".rail-search-input")
    pending = []
    page.route("**/projects.json?q=company&*", pending.append, times=1)
    with page.expect_request("**/projects.json?q=company&*"):
        search.fill("company")
    number = page.locator(".page-number")
    number.fill("3")
    pending[0].continue_()
    expect(page.locator("tbody .badge-ver")).to_have_count(100)
    expect(number).to_have_value("3")
    number.press("Enter")
    expect(number).to_have_value("3")
    search.fill("Company ")
    expect(page).to_have_url(re.compile(r"[?&]q=Company&page=3$"))
    link = page.locator(".pkg-name-link").nth(36)
    link.click()
    expect(page.locator(".file-row")).to_have_count(1)
    page.go_back()
    expect(number).to_have_value("3")
    expect(link).to_be_in_viewport()
    search.fill("demo==1.0")
    search.press("Enter")
    expect(page.locator(".cmd-code")).to_contain_text("demo==1.0")
    expect(page.locator(".file-name-link")).to_contain_text("1.0-3")
    page.locator(".breadcrumb a").click()
    expect(page.locator("tbody tr")).to_have_count(100)


def test_directory_pages_only_below_multiple_pages(page):
    page.goto("/")
    pager = page.locator(".directory-pages")
    expect(pager).to_have_count(1)
    expect(page.locator(".table-card + .directory-pages")).to_be_visible()
    search = page.locator(".rail-search-input")
    search.fill("library-00")
    expect(page.locator("tbody .badge-ver")).to_have_count(100)
    expect(pager).to_be_hidden()
    search.fill("no-such-package")
    expect(page.locator("tbody tr")).to_have_count(0)
    expect(pager).to_be_hidden()
    search.clear()
    expect(pager).to_be_visible()
    pager.get_by_role("button", name="Next page").click()
    expect(page.locator(".page-number")).to_have_value("2")
    pager.get_by_role("button", name="Previous page").click()
    expect(page.locator(".page-number")).to_have_value("1")


def test_descending_exact_search(page):
    page.goto("/simple/")
    expect(page.locator("tbody .badge-ver")).to_have_count(100)
    page.locator("th button").first.click()
    expect(page.locator(".pkg-name-link").first).to_have_text("signed")
    for term in ("company==1.0", "company-1.0-py3-none-any.whl"):
        search = page.locator(".rail-search-input")
        search.fill(term)
        expect(page.locator(".pkg-name-link")).to_have_text(["company"])
        expect(page.locator("tbody .badge-ver")).to_have_text(["1.0"])
        search.clear()
        expect(page.locator("tbody .badge-ver")).to_have_count(100)


def test_saved_metadata_order_uses_one_summary(page):
    page.goto("/")
    expect(page.locator("tbody .badge-ver")).to_have_count(100)
    page.locator("th").nth(2).locator("button").click()
    expect(page.locator(".pkg-name-link").first).to_have_text("demo")
    reads = []
    page.on(
        "request",
        lambda req: (
            reads.append(req.url) if "projects.json" in req.url else None
        ),
    )
    page.reload()
    expect(page.locator(".pkg-name-link").first).to_have_text("demo")
    assert len(reads) == 1 and reads[0].endswith("/projects.json")


def test_pin_download_and_unavailable_release(page):
    page.goto("/simple/demo/")
    expect(page.locator(".ver-card")).to_have_count(20)
    older = page.locator('[data-version="39"]')
    older.locator(".ver-card-head").click()
    expect(page.locator(".cmd-code")).to_contain_text("demo==40")
    page.get_by_label("Filter version", exact=True).select_option("39")
    page.locator(".cmd-copy-btn").click()
    expect(page.locator(".cmd-copy-btn")).to_have_text("Copied")
    assert page.evaluate("navigator.clipboard.readText()").endswith("demo==39")
    with page.expect_download() as info:
        older.locator(".file-name-link").click()
    assert info.value.path().read_bytes() == b"archive"
    expect(older.locator(".file-info")).to_have_count(0)
    page.goto("/simple/demo/#41")
    expect(page.locator(".file-yanked")).to_contain_text("missing dependency")
    expect(page.locator(".cmd-dock")).to_be_hidden()
    page.goto("/simple/signed/")
    expect(page.locator(".install-target")).to_contain_text("Signatures only")
    expect(page.locator(".cmd-dock")).to_be_hidden()


def test_release_pin_is_not_a_wheel_build(page):
    def open_search(term):
        page.goto("/simple/")
        expect(page.locator("tbody .badge-ver")).to_have_count(100)
        search = page.locator(".rail-search-input")
        search.fill(term)
        search.press("Enter")

    open_search("demo==1.0-3")
    expect(page.locator(".ver-warning")).to_contain_text("Version not found")
    expect(page.locator(".cmd-dock")).to_be_hidden()
    expect(page.locator(".install-target")).to_be_hidden()
    page.get_by_label("Filter version", exact=True).select_option("40")
    expect(page.locator(".cmd-code")).to_contain_text("demo==40")
    open_search("post==1.0-3")
    expect(page.locator(".cmd-code")).to_contain_text("post==1.0.post3")
    expect(page.locator(".file-name-link")).to_have_text("post-1.0.post3.zip")
    open_search("post-1.0-3-py3-none-any.whl")
    expect(page.locator(".install-target")).to_have_text("Install target: 1.0")
    expect(page.locator(".cmd-code")).to_have_text(re.compile(r"post==1\.0$"))
    expect(page.locator(".file-name-link")).to_have_text(
        "post-1.0-3-py3-none-any.whl"
    )


def test_available_source_and_missing_wheel_build(page):
    page.goto("/simple/")
    expect(page.locator("tbody .badge-ver")).to_have_count(100)
    search = page.locator(".rail-search-input")
    search.fill("mixed==1.0")
    search.press("Enter")
    expect(page.locator(".file-name-link")).to_have_text("mixed-1.0.zip")
    expect(page.locator(".cmd-code")).to_have_text(re.compile(r"mixed==1\.0$"))
    page.goto("/simple/mixed/#1.0-3")
    expect(page.locator(".install-target")).to_contain_text("Yanked release")
    expect(page.locator(".cmd-dock")).to_be_hidden()
    page.goto("/simple/mixed/#1.0-4")
    expect(page.locator(".ver-warning")).to_contain_text("Version not found")
    expect(page.locator(".cmd-dock")).to_be_hidden()


def test_pin_yanked_build_does_not_offer_newer_release(page):
    page.goto("/simple/")
    expect(page.locator("tbody .badge-ver")).to_have_count(100)
    search = page.locator(".rail-search-input")
    search.fill("old==1.0")
    search.press("Enter")
    expect(page.locator(".file-yanked")).to_contain_text("withdrawn")
    expect(page.locator(".install-target")).to_contain_text("Yanked release")
    expect(page.locator(".cmd-dock")).to_be_hidden()


def test_file_filters_and_shared_links(page):
    page.goto("/simple/demo/#40")
    expect(page.locator(".file-row")).to_have_count(50)
    page.locator(".ver-files .release-pages button").last.click()
    expect(page.locator(".file-row")).to_have_count(12)
    toggle = page.get_by_role("button", name="Advanced filters")
    basic = page.locator(".file-filter-name, .file-filter-reset")
    positions = "els => els.map(el => [el.offsetLeft, el.offsetTop])"
    before = basic.evaluate_all(positions)
    toggle.click()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    assert basic.evaluate_all(positions) == before
    abi = page.locator('[data-filter="abi"]')
    platform = page.locator('[data-filter="platform"]')
    assert abi.bounding_box()["y"] == platform.bounding_box()["y"]
    abi.select_option("cp313t")
    expect(page.locator(".file-row")).to_have_count(1)
    page.locator(".file-meta").click()
    info = page.locator(".file-info")
    filename = page.locator(".file-name-link").text_content()
    expect(info).to_contain_text("musllinux")
    expect(info).not_to_contain_text(filename)
    expect(info).to_contain_text("0 B · 2024-01-02 00:04:05")
    info.locator(".btn-hash").first.click()
    expect(info).to_be_visible()
    assert page.evaluate("navigator.clipboard.readText()") == filename
    page.locator(".file-meta").click()
    expect(page.locator(".file-info")).to_have_count(0)
    toggle = page.locator(".file-toggle")
    toggle.press("Enter")
    expect(toggle).to_have_attribute("aria-expanded", "true")
    toggle.press("Space")
    expect(toggle).to_have_attribute("aria-expanded", "false")
    page.locator(".ver-copy-link:visible").click()
    expect(page.locator(".ver-copy-link:visible")).to_have_text("Copied")
    shared = page.evaluate("navigator.clipboard.readText()")
    page.goto("/")
    page.goto(shared)
    expect(page.locator('[data-filter="abi"]')).to_have_value("cp313t")
    page.locator(".file-filter-reset").click()
    expect(page.locator(".file-row")).to_have_count(50)
    page.go_back()
    expect(page.locator(".file-row")).to_have_count(1)


def test_narrow_focus_and_appearance(page):
    page.set_viewport_size({"width": 320, "height": 650})
    page.goto("/")
    link = page.locator(".pkg-name-link").first
    link.focus()
    page.keyboard.press("Control+k")
    expect(page.locator(".rail-search-input")).to_be_focused()
    page.keyboard.press("Escape")
    expect(link).to_be_focused()
    assert link.evaluate("a => a.getBoundingClientRect().right <= innerWidth")
    page.locator(".mobile-menu-btn").click()
    root = page.locator("html")
    expect(root).to_have_attribute("data-theme", "light")
    page.get_by_role("button", name="Switch to dark theme").click()
    expect(root).to_have_attribute("data-theme", "dark")
    expect(page.get_by_role("button", name="Use system")).to_have_count(0)
    page.reload()
    expect(root).to_have_attribute("data-theme", "light")
    page.emulate_media(color_scheme="dark")
    expect(root).to_have_attribute("data-theme", "dark")
    page.goto("/simple/demo/")
    expect(root).to_have_attribute("data-theme", "dark")
    page.emulate_media(color_scheme="light")
    expect(root).to_have_attribute("data-theme", "light")


def test_plain_directory_and_files(browser, repository):
    with browser.new_context(
        java_script_enabled=False, base_url=repository
    ) as context:
        page = context.new_page()
        page.goto("/simple/")
        page.get_by_text("All projects").click()
        page.mouse.wheel(0, 100000)
        expect(page.locator("a").last).to_be_in_viewport()
        page.goto("/simple/demo/")
        page.get_by_text("All files").click()
        expect(page.locator("a")).to_have_count(103)
