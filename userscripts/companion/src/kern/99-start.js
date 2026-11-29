  // =====================================================================
  // Start
  // =====================================================================
  if (location.hostname === BRUECKE.BK_HOST) {
    if (BRUECKE.imRahmen()) { try { BRUECKE.rahmen(); } catch (e) { console.warn('[Swinger Companion] Briefkasten', e); } }
    return;
  }
  BRUECKE.einbetten();
  SC.starten();
  SC.gedaechtnisStarten();
  if (typeof SC.W.__scTest === 'function') SC.W.__scTest(SC, BRUECKE);   // nur für die Tests
