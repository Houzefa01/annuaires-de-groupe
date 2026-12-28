// Appliqué avant l'affichage : clair par défaut, choix gardé sur l'appareil (comme l'annuaire Moodle).
try { const t = localStorage.getItem('annuaire-theme'); if (t === 'clair' || t === 'sombre') document.documentElement.dataset.theme = t; } catch (e) { /* stockage refusé */ }
