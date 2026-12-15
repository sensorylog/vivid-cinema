import { test, expect } from "@playwright/test";

const routes = [
  "/home.html",
  "/discover.html",
  "/library.html",
  "/for-you.html",
  "/search.html",
  "/account.html",
  "/african-stories.html",
  "/watch.html",
  "/anime.html",
  "/anime-premium-title.html?id=1&type=tv",
  "/anime-premium-watch.html?id=1&type=tv&season=1&episode=1",
  "/anime-premium-library.html",
  "/community.html"
];

test("core app routes remain navigable with the service worker active", async ({ page }) => {
  const failedNavigations = [];
  page.on("requestfailed", request => {
    // Firebase Auth and other third-party iframes can be cancelled when the test
    // navigates away from a route. Only local app-document failures are relevant.
    if (request.isNavigationRequest() && request.url().startsWith("http://127.0.0.1:4173/")) {
      failedNavigations.push({
        url: request.url(),
        error: request.failure()?.errorText || "navigation failed"
      });
    }
  });

  const first = await page.goto("/home.html", { waitUntil: "commit" });
  expect(first?.status()).toBe(200);

  expect(new URL(page.url()).origin).toBe("http://127.0.0.1:4173");

  // controllerchange intentionally reloads the first page. Poll from the Playwright
  // side so that the test survives the app's reload without holding one JS context open.
  let controlled = false;
  for (let attempt = 0; attempt < 20 && !controlled; attempt += 1) {
    await page.waitForTimeout(1_000);
    try {
      controlled = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
    } catch {
      // The expected controllerchange reload can destroy a single evaluation context.
    }
  }
  expect(controlled, "service worker should control the local app after activation").toBe(true);

  for (const route of routes) {
    const response = await page.goto(route, { waitUntil: "commit" });
    expect(response, "navigation response missing for " + route).not.toBeNull();
    expect(response.status(), "unexpected HTTP status for " + route).toBe(200);
    expect(new URL(page.url()).pathname).toBe(new URL(route, "http://127.0.0.1:4173").pathname);
  }

  expect(failedNavigations).toEqual([]);
});


async function dismissTransientHomeOverlays(page) {
  const onboardingSkip = page.locator("#vivid-onboarding-skip");
  await onboardingSkip.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
  if (await onboardingSkip.isVisible().catch(() => false)) await onboardingSkip.click();
  const inviteClose = page.locator("#vivid-social-invite .vivid-social-invite-close");
  await inviteClose.waitFor({ state: "visible", timeout: 1000 }).catch(() => {});
  if (await inviteClose.isVisible().catch(() => false)) await inviteClose.click();
}

test("mobile navigation stays within five destinations and exposes secondary routes through More", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/home.html", { waitUntil: "domcontentloaded" });
  await dismissTransientHomeOverlays(page);
  await expect(page.locator(".vivid-navlinks a[href='my-downloads.html']")).toHaveCount(0);
  await expect(page.locator(".vivid-mobile-nav a[href='my-downloads.html']")).toHaveCount(0);
  await expect(page.locator(".vivid-mobile-nav a")).toHaveCount(4);
  await expect(page.locator(".vivid-mobile-nav button[data-vivid-more-navigation]")).toHaveCount(1);
  await expect(page.locator(".vivid-mobile-nav a")).toHaveCount(4);
  await page.locator("[data-vivid-more-navigation]").click();
  const moreMenu = page.locator("#vivid-more-menu");
  await expect(moreMenu).toBeVisible();
  for (const href of ["discover.html", "anime.html", "live.html", "library.html", "african-stories.html", "account.html", "search.html"]) {
    await expect(moreMenu.locator("a[href='" + href + "']")).toHaveCount(1);
  }
  await expect(moreMenu.locator("a[href='live.html']")).toContainText("Live");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator(".vivid-navlinks a")).toHaveCount(9);
  for (const href of ["collection.html?collection=movies", "collection.html?collection=tv", "anime.html", "live.html", "african-stories.html", "library.html"]) {
    await expect(page.locator(".vivid-navlinks a[href='" + href + "']")).toHaveCount(1);
  }
  const profileLink = page.locator(".vivid-navlinks #auth-link");
  await expect(profileLink).toHaveCount(1);
  await expect(profileLink).toHaveAttribute("href", /auth\.html$/);
  await expect(profileLink).toHaveAttribute("aria-label", /sign in|account/i);
});

test("retired community routes show a transition notice without social controls", async ({page}) => {
  for (const route of ["/community.html","/watch-rooms.html","/watch-room-cinema.html"]) {
    await page.goto(route,{waitUntil:"domcontentloaded"});
    await expect(page.getByRole("heading",{name:/community experience has ended|watch rooms have ended/i})).toBeVisible();
    await expect(page.locator("form,textarea,[data-open-dialog]")).toHaveCount(0);
  }
});


test("tablet and desktop use a permanent full navigation sidebar with independent scrolling", async ({ page }) => {
  for (const viewport of [{ width: 800, height: 620 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/home.html", { waitUntil: "domcontentloaded" });
    await dismissTransientHomeOverlays(page);
    const panel = page.locator("header.vivid-sidebar-header");
    const links = panel.locator(".vivid-navlinks a");
    await expect(panel).toBeVisible();
    await expect(panel.locator(".vivid-brand-wordmark")).toBeVisible();
    await expect(panel.locator(".vivid-sidebar-toggle")).toHaveCount(0);
    await expect(page.locator(".vivid-navigation-trigger,.vivid-navigation-backdrop")).toHaveCount(0);
    await expect(links.first().locator("span")).toBeVisible();
    expect(await panel.evaluate(element => getComputedStyle(element).position)).toBe("fixed");
    expect(await panel.evaluate(element => getComputedStyle(element).overflowY)).toBe("auto");
    expect(await page.locator("body").evaluate(element => getComputedStyle(element).overflow)).not.toBe("hidden");
    expect(await page.locator("body").evaluate(element => parseFloat(getComputedStyle(element).paddingLeft))).toBeGreaterThan(160);
    expect(await links.count()).toBeGreaterThan(8);
    for (const label of ["Home","Discover","Movies","Series","Anime","Live","News","Library","Account"]) {
      await expect(panel.getByRole("link",{name:new RegExp(label,"i")}).first()).toBeVisible();
    }
    const scrollBefore = await panel.evaluate(element => element.scrollTop);
    await panel.hover();
    await page.mouse.wheel(0, 320);
    if (await panel.evaluate(element => element.scrollHeight > element.clientHeight)) {
      await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBeGreaterThan(scrollBefore);
    }
    await page.mouse.move(viewport.width - 30, viewport.height - 30);
    await page.mouse.wheel(0, 360);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }
});

test("Vivid home companion rail links only to existing catalogue and app destinations", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/home.html", { waitUntil: "domcontentloaded" });
  const rail = page.locator(".vivid-home-context-rail");
  await expect(rail).toBeVisible();
  for (const href of ["#continue-section","#top-rated","#trending","discover.html","for-you.html","live.html","news.html","downloads.html"]) {
    await expect(rail.locator('a[href="' + href + '"]')).toHaveCount(1);
  }
  await expect(rail).not.toContainText(/downloaded|offline library/i);
});
test("the primary cards share one premium corner radius across page families", async ({ page }) => {
  const cases = [
    { route: "/home.html", selector: ".vivid-card" },
    { route: "/home.html", selector: ".vivid-feature-card" },
    { route: "/collection.html?collection=movies", selector: ".vivid-collection-card" },
    { route: "/library.html", selector: ".vivid-library-card" },
    { route: "/news.html", selector: ".vivid-news-card" },
    { route: "/live.html", selector: ".vivid-live-channel" },
    { route: "/account.html", selector: ".account-card" },
    { route: "/downloads.html", selector: ".download-card" },
    { route: "/profiles.html", selector: ".profile-card" }
  ];
  for (const item of cases) {
    await page.goto(item.route, { waitUntil: "domcontentloaded" });
    const radius = await page.evaluate(selector => {
      const probe = document.createElement("div");
      probe.className = selector.slice(1);
      document.body.append(probe);
      const value = getComputedStyle(probe).borderTopLeftRadius;
      probe.remove();
      return value;
    }, item.selector);
    expect(radius, item.route + " should use the shared premium card radius").toBe("20px");
  }
});

test("phone navigation keeps its bottom bar and does not show the desktop drawer trigger", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/home.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".vivid-navigation-trigger")).toBeHidden();
  await expect(page.locator(".vivid-mobile-nav")).toBeVisible();
});


test("every published Vivid page receives the shared design foundation", async ({ page }) => {
  const routes = [
    "404.html","about.html","accessibility.html","account.html","achievements.html",
    "african-stories-admin.html","african-stories-submit.html","african-stories-watch.html",
    "african-stories.html","anime-premium-library.html","anime-premium-title.html",
    "anime-premium-watch.html","anime-premium.html","anime-streaming.html","anime.html",
    "auth-diagnostics.html","auth.html","collection.html","community.html","contact.html",
    "cookies.html","discover.html","donate.html","donation-success.html","downloads.html",
    "for-you.html","forgot-password.html","free-movies.html","help.html","home.html",
    "index.html","library.html","live.html","login.html","moderator.html","my-downloads.html",
    "news-story.html","news.html","offline-downloads.html","offline.html","parent-controls.html",
    "person.html","privacy.html","profiles.html","search.html","terms.html","title.html",
    "tv-shows.html","verify-email.html","watch-room-cinema.html","watch-rooms.html","watch.html"
  ];
  for (const route of routes) {
    const response = await page.goto("/" + route, { waitUntil: "domcontentloaded" });
    expect(response?.status(), route + " should be published").toBe(200);
    await expect(page.locator("body"), route + " should use the shared Vivid experience class").toHaveClass(/vivid-app-experience/);
    await page.waitForFunction(() => {
      const link = document.querySelector('link[href*="vivid-unified-experience.css?v=6"], link[data-vivid-app-shell-styles]');
      return Boolean(link?.sheet);
    }, undefined, { timeout: 10000 });
    const sharedLayerLoaded = await page.evaluate(() => {
      const link = document.querySelector('link[href*="vivid-unified-experience.css?v=6"], link[data-vivid-app-shell-styles]');
      return Boolean(link?.sheet);
    });
    expect(sharedLayerLoaded, route + " should load the shared Vivid design layer").toBe(true);
    const designTokens = await page.evaluate(() => {
      const styles = getComputedStyle(document.documentElement);
      return {
        border: styles.getPropertyValue("--vivid-ui-border").trim(),
        surface: styles.getPropertyValue("--vivid-ui-surface").trim(),
        pageTitle: styles.getPropertyValue("--vivid-type-page-title").trim()
      };
    });
    expect(designTokens.border, route + " should define the shared border token").not.toBe("");
    expect(designTokens.surface, route + " should define the shared surface token").not.toBe("");
    expect(designTokens.pageTitle, route + " should define the shared page-title token").not.toBe("");
  }
});


test("downloads page keeps Windows downloads active and the Android listing disabled", async ({ page }) => {
  await page.goto("/downloads.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#windows-installer")).toBeVisible();
  await expect(page.locator("#windows-portable")).toBeVisible();
  await expect(page.locator("#android-app-listing")).toBeVisible();
  await expect(page.locator("#android-app-listing")).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#android-apk")).toHaveCount(0);
  await expect(page.locator(".downloads-browser-note")).toContainText("Vivid Cinema Windows app");
  await expect(page.locator(".downloads-browser-note")).toContainText("website are unavailable");
});


test("dashboard and utility panels share the same raised surface geometry", async ({ page }) => {
  const cases = [
    { route: "/parent-controls.html", selector: ".parent-controls-card" },
    { route: "/achievements.html", selector: ".achievement-summary-stat" },
    { route: "/for-you.html", selector: ".recall-chat-panel" },
    { route: "/donate.html", selector: ".donate-payment-card" },
    { route: "/offline.html", selector: ".vivid-pwa-offline-card" },
    { route: "/anime-premium-library.html", selector: ".vap-library-section" }
  ];
  for (const item of cases) {
    await page.goto(item.route, { waitUntil: "domcontentloaded" });
    const radius = await page.evaluate(selector => {
      const probe = document.createElement("div");
      probe.className = selector.slice(1);
      document.body.append(probe);
      const value = getComputedStyle(probe).borderTopLeftRadius;
      probe.remove();
      return value;
    }, item.selector);
    expect(radius, item.route + " should use the shared raised-panel radius").toBe("22px");
  }
});


test("captures desktop and phone visual review baselines for every major page family", async ({ page }, testInfo) => {
  const families = [
    ["home", "/home.html"],
    ["discover", "/discover.html"],
    ["title", "/title.html?id=550"],
    ["watch", "/watch.html?id=550&type=movie"],
    ["anime", "/anime.html"],
    ["library", "/library.html"],
    ["account", "/account.html"],
    ["news", "/news.html"],
    ["live", "/live.html"],
    ["downloads", "/downloads.html"],
    ["auth", "/auth.html"],
    ["donate", "/donate.html"],
    ["help", "/help.html"],
    ["profiles", "/profiles.html"]
  ];
  await page.setViewportSize({ width: 1440, height: 960 });
  for (const [name, route] of families) {
    const response = await page.goto(route, { waitUntil: "domcontentloaded" });
    expect(response?.status(), name + " desktop screenshot route").toBe(200);
    await page.screenshot({ path: testInfo.outputPath(name + "-desktop.png") });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [name, route] of families.slice(0, 8)) {
    const response = await page.goto(route, { waitUntil: "domcontentloaded" });
    expect(response?.status(), name + " phone screenshot route").toBe(200);
    await page.screenshot({ path: testInfo.outputPath(name + "-phone.png") });
  }
});


test("title and watch pages use the same premium media frame and information surfaces", async ({ page }) => {
  const cases = [
    { route: "/title.html?id=550", selector: ".vivid-title-information", radius: "22px" },
    { route: "/watch.html?id=550&type=movie", selector: ".vivid-player-frame", radius: "20px" }
  ];
  for (const item of cases) {
    await page.goto(item.route, { waitUntil: "domcontentloaded" });
    const radius = await page.evaluate(selector => {
      const probe = document.createElement("div");
      probe.className = selector.slice(1);
      document.body.append(probe);
      const value = getComputedStyle(probe).borderTopLeftRadius;
      probe.remove();
      return value;
    }, item.selector);
    expect(radius, item.route + " should use the shared media surface geometry").toBe(item.radius);
  }
});


test("Back returns to the actual previous internal page", async ({ page }) => {
  await page.goto("/home.html", { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/downloads.html";
    link.id = "test-open-downloads";
    link.textContent = "Open downloads";
    document.body.append(link);
  });
  await page.locator("#test-open-downloads").click();
  await expect(page).toHaveURL(/\/downloads\.html$/);
  const back = page.locator("[data-vivid-back]").first();
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute("href", /home\.html/);
  await back.click();
  await expect(page).toHaveURL(/\/home\.html$/);

  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/library.html";
    link.id = "test-open-library";
    link.textContent = "Open library";
    document.body.append(link);
  });
  await page.locator("#test-open-library").click();
  await expect(page).toHaveURL(/\/library\.html$/);
  await page.locator("[data-vivid-back]").first().click();
  await expect(page).toHaveURL(/\/home\.html$/);
});

test("deep-linked title pages expose a safe Back control", async ({ page }) => {
  await page.goto("/title.html?id=550", { waitUntil: "domcontentloaded" });
  const back = page.locator("[data-vivid-back]").first();
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute("href", /home\.html/);
});


test("desktop and tablet navigation is a permanent compact icon rail", async ({ page }) => {
  for (const width of [800, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/home.html", { waitUntil: "domcontentloaded" });
    await dismissTransientHomeOverlays(page);
    const panel = page.locator("header.vivid-sidebar-header");
    const links = panel.locator(".vivid-navlinks a");
    const toggle = panel.locator(".vivid-sidebar-toggle");
    await expect(panel).toBeVisible();
    await expect(toggle).toBeVisible();
    await expect(page.locator(".vivid-navigation-trigger")).toHaveCount(0);
    await expect(page.locator(".vivid-navigation-backdrop")).toHaveCount(0);
    expect(await page.locator("body").evaluate(element => getComputedStyle(element).paddingLeft)).toBe("88px");
    expect(await panel.evaluate(element => getComputedStyle(element).width)).toBe("76px");
    expect(await panel.evaluate(element => getComputedStyle(element).overflowY)).toBe("auto");
    expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).not.toBe("hidden");
    expect(await links.count()).toBeGreaterThan(8);
    await expect(links.first().locator("i")).toBeVisible();
    await expect(links.first().locator("span")).toBeHidden();

    await panel.hover();
    await expect.poll(() => panel.evaluate(element => Math.round(element.getBoundingClientRect().width))).toBe(256);
    await expect(links.first().locator("span")).toBeVisible();
    await expect(panel.locator(".vivid-nav-section-label").first()).toBeVisible();

    await toggle.click();
    await expect(page.locator("body")).toHaveClass(/vivid-sidebar-expanded/);
    await page.evaluate(() => document.activeElement?.blur());
    await page.mouse.move(width - 30, 24);
    await expect.poll(() => panel.evaluate(element => Math.round(element.getBoundingClientRect().width))).toBe(256);
    await panel.hover();
    await toggle.click();
    await expect(page.locator("body")).not.toHaveClass(/vivid-sidebar-expanded/);
    await page.evaluate(() => document.activeElement?.blur());
    await page.mouse.move(width - 30, 24);
    await expect.poll(() => panel.evaluate(element => Math.round(element.getBoundingClientRect().width))).toBe(76);

    const metrics = await panel.evaluate(element => ({
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      bodyPosition: getComputedStyle(document.body).position,
      bodyOverflow: getComputedStyle(document.body).overflow
    }));
    expect(metrics.bodyPosition).not.toBe("fixed");
    expect(metrics.bodyOverflow).not.toBe("hidden");
    if (metrics.scrollHeight > metrics.clientHeight) {
      await panel.hover();
      await page.mouse.wheel(0, 260);
      await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    }
    await page.mouse.move(width - 30, height - 24);
    await page.mouse.wheel(0, 280);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }
});

test("desktop and tablet rail links navigate directly without opening or dismissing a drawer", async ({ page }) => {
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/home.html", { waitUntil: "domcontentloaded" });
    const panel = page.locator("header.vivid-sidebar-header");
    await panel.hover();
    const discover = panel.locator('.vivid-navlinks a[href="discover.html"]');
    await expect(discover).toBeVisible();
    await discover.click();
    await expect(page).toHaveURL(/\/discover\.html$/);
    await expect(page.locator("header.vivid-sidebar-header")).toBeVisible();
    await expect(page.locator("body")).not.toHaveClass(/vivid-sidebar-open/);

    await page.locator("header.vivid-sidebar-header").hover();
    const search = page.locator('header.vivid-sidebar-header .vivid-nav-tools a[href="search.html"]');
    await expect(search).toBeVisible();
    await search.click();
    await expect(page).toHaveURL(/\/search\.html$/);
    await expect(page.locator("header.vivid-sidebar-header")).toBeVisible();
  }
});
