// Checkliste nach den Empfehlungen des Bundesamts für Bevölkerungsschutz und
// Katastrophenhilfe (BBK) für einen Vorrat von 10 Tagen pro Person
// (Ratgeber für Notfallvorsorge und richtiges Handeln in Notsituationen).
// Mengen gelten für 1 Person und werden mit der Personenzahl aus den Einstellungen multipliziert.
// Die Lebensmittel-Beispiele sind Vorschläge – die Nutzerin passt Namen und Mengen beim Übernehmen an.

export const BBK_SOURCE = 'Nach den Empfehlungen des BBK (Bundesamt für Bevölkerungsschutz und Katastrophenhilfe) für 10 Tage, www.bbk.bund.de';

export const BBK_GROUPS = [
  {
    title: 'Getränke – 20 Liter pro Person',
    hint: 'Etwa 2 Liter pro Tag zum Trinken. Mineralwasser, Säfte oder Tee.',
    items: [
      { key: 'wasser', name: 'Mineralwasser', category: 'Getränke', quantity: 14, unit: 'Liter' },
      { key: 'saft', name: 'Fruchtsaft (haltbar)', category: 'Getränke', quantity: 6, unit: 'Liter' },
    ],
  },
  {
    title: 'Getreide, Brot, Kartoffeln, Nudeln, Reis – 3,5 kg',
    hint: 'Zum Beispiel Knäckebrot, Zwieback, Nudeln, Reis, Haferflocken.',
    items: [
      { key: 'nudeln', name: 'Nudeln', category: 'Trockenwaren', quantity: 1, unit: 'kg' },
      { key: 'reis', name: 'Reis', category: 'Trockenwaren', quantity: 1, unit: 'kg' },
      { key: 'knaeckebrot', name: 'Knäckebrot / Zwieback', category: 'Trockenwaren', quantity: 0.5, unit: 'kg' },
      { key: 'haferflocken', name: 'Haferflocken', category: 'Trockenwaren', quantity: 0.5, unit: 'kg' },
      { key: 'kartoffelpueree', name: 'Kartoffelpüree (Trockenprodukt)', category: 'Trockenwaren', quantity: 0.5, unit: 'kg' },
    ],
  },
  {
    title: 'Gemüse und Hülsenfrüchte – 4,0 kg',
    hint: 'Am besten in Gläsern oder Dosen, zum Beispiel Bohnen, Erbsen, Mais, Linsen.',
    items: [
      { key: 'gemuese', name: 'Gemüse in Dosen oder Gläsern', category: 'Konserven', quantity: 2.5, unit: 'kg' },
      { key: 'huelsen', name: 'Linsen, Bohnen oder Erbsen (Dose)', category: 'Konserven', quantity: 1.5, unit: 'kg' },
    ],
  },
  {
    title: 'Obst und Nüsse – 2,5 kg',
    hint: 'Obstkonserven, Trockenobst, Nüsse.',
    items: [
      { key: 'obst', name: 'Obst in Dosen oder Gläsern', category: 'Konserven', quantity: 2, unit: 'kg' },
      { key: 'nuesse', name: 'Nüsse / Trockenobst', category: 'Trockenwaren', quantity: 0.5, unit: 'kg' },
    ],
  },
  {
    title: 'Milch und Milchprodukte – 2,6 kg',
    hint: 'H-Milch, Hartkäse, Milchpulver.',
    items: [
      { key: 'hmilch', name: 'H-Milch', category: 'Getränke', quantity: 2, unit: 'Liter' },
      { key: 'kaese', name: 'Hartkäse', category: 'Sonstiges', quantity: 0.6, unit: 'kg' },
    ],
  },
  {
    title: 'Fisch, Fleisch, Eier – 1,5 kg',
    hint: 'Thunfisch, Würstchen oder Fleisch in Dosen, Volleipulver.',
    items: [
      { key: 'fisch', name: 'Fisch in Dosen', category: 'Konserven', quantity: 0.75, unit: 'kg' },
      { key: 'fleisch', name: 'Fleisch oder Wurst in Dosen', category: 'Konserven', quantity: 0.75, unit: 'kg' },
    ],
  },
  {
    title: 'Fette und Öle – 0,36 kg',
    hint: 'Speiseöl, Butterschmalz.',
    items: [
      { key: 'oel', name: 'Speiseöl', category: 'Sonstiges', quantity: 0.5, unit: 'Liter' },
    ],
  },
  {
    title: 'Sonstiges nach Belieben',
    hint: 'Zucker, Honig, Marmelade, Salz, Fertiggerichte, Brühe, Kekse.',
    items: [
      { key: 'fertig', name: 'Fertiggerichte (Dose)', category: 'Fertiggerichte', quantity: 4, unit: 'Stück' },
      { key: 'honig', name: 'Honig oder Marmelade', category: 'Sonstiges', quantity: 1, unit: 'Stück' },
      { key: 'zucker', name: 'Zucker', category: 'Trockenwaren', quantity: 0.5, unit: 'kg' },
      { key: 'salz', name: 'Jodsalz', category: 'Trockenwaren', quantity: 1, unit: 'Packungen' },
      { key: 'bruehe', name: 'Instantbrühe', category: 'Trockenwaren', quantity: 1, unit: 'Packungen' },
      { key: 'kekse', name: 'Hartkekse / Salzstangen', category: 'Trockenwaren', quantity: 2, unit: 'Packungen' },
    ],
  },
  {
    title: 'Hygiene und Hausapotheke',
    hint: 'Persönliche Medikamente, Erste-Hilfe-Material, Seife, Toilettenpapier.',
    perPerson: false,
    items: [
      { key: 'medikamente', name: 'Persönliche Medikamente', category: 'Hygiene/Medizin', quantity: 1, unit: 'Packungen' },
      { key: 'ersthilfe', name: 'Verbandskasten', category: 'Hygiene/Medizin', quantity: 1, unit: 'Stück' },
      { key: 'schmerzmittel', name: 'Schmerz- und Fiebermittel', category: 'Hygiene/Medizin', quantity: 1, unit: 'Packungen' },
      { key: 'toilettenpapier', name: 'Toilettenpapier', category: 'Hygiene/Medizin', quantity: 1, unit: 'Packungen' },
      { key: 'seife', name: 'Seife / Desinfektionsmittel', category: 'Hygiene/Medizin', quantity: 1, unit: 'Stück' },
      { key: 'feuchttuecher', name: 'Feuchttücher', category: 'Hygiene/Medizin', quantity: 2, unit: 'Packungen' },
    ],
  },
  {
    title: 'Für den Stromausfall',
    hint: 'Licht, Radio und Batterien – ohne Ablaufdatum, aber gut zu wissen, wo sie liegen.',
    perPerson: false,
    items: [
      { key: 'radio', name: 'Batterie- oder Kurbelradio', category: 'Sonstiges', quantity: 1, unit: 'Stück' },
      { key: 'taschenlampe', name: 'Taschenlampe', category: 'Sonstiges', quantity: 1, unit: 'Stück' },
      { key: 'batterien', name: 'Ersatzbatterien', category: 'Sonstiges', quantity: 1, unit: 'Packungen' },
      { key: 'kerzen', name: 'Kerzen und Streichhölzer', category: 'Sonstiges', quantity: 1, unit: 'Packungen' },
      { key: 'campingkocher', name: 'Campingkocher mit Kartuschen', category: 'Sonstiges', quantity: 1, unit: 'Stück' },
      { key: 'bargeld', name: 'Bargeld in kleinen Scheinen', category: 'Sonstiges', quantity: 1, unit: 'Stück' },
    ],
  },
];

/** Menge für n Personen, sinnvoll gerundet. */
export function scaledQuantity(item, group, persons) {
  if (group.perPerson === false) return item.quantity;
  const q = item.quantity * Math.max(1, persons);
  if (item.unit === 'Stück' || item.unit === 'Packungen') return Math.ceil(q);
  return Math.round(q * 10) / 10;
}
