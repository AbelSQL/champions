// Fills the public website with the text the owner manages in the staff portal.
(async function () {
  document.getElementById('year').textContent = new Date().getFullYear();
  let site;
  try {
    site = await (await fetch('/api/site')).json();
  } catch {
    return; // keep the built-in text if the server can't be reached
  }

  document.querySelectorAll('[data-site]').forEach((el) => {
    const value = site[el.dataset.site];
    if (!value) return;
    el.textContent = value;
    const scheme = el.dataset.siteHref;
    if (scheme === 'tel') el.href = 'tel:' + value.replace(/[^\d+]/g, '');
    if (scheme === 'mailto') el.href = 'mailto:' + value;
  });

  document.querySelectorAll('[data-menu]').forEach((ul) => {
    ul.replaceChildren();
    for (const line of String(site[ul.dataset.menu] || '').split('\n')) {
      if (!line.trim()) continue;
      const [item, price] = line.split(/\s+[—–-]\s+(?=[^—–-]*$)/);
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = item.trim();
      li.append(name);
      if (price) {
        const p = document.createElement('span');
        p.className = 'price';
        p.textContent = price.trim();
        li.append(p);
      }
      ul.append(li);
    }
  });

  if (site.phone) document.getElementById('call-btn').href = 'tel:' + site.phone.replace(/[^\d+]/g, '');
  if (site.business_name) document.title = `${site.business_name} — ${site.tagline || ''}`.replace(/ — $/, '');
})();
