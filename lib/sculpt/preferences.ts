export type ThemeId = 'dark' | 'light' | 'ocean' | 'sunset' | 'forest';
export type LangId = 'en' | 'tr';

export interface ThemeDef {
  id: ThemeId;
  swatch: string;
  sceneBg: string;
  gridMain: string;
  gridSub: string;
  isLight: boolean;
}

export const THEME_OPTIONS: ThemeDef[] = [
  {
    id: 'dark',
    swatch: '#191c22',
    sceneBg: '#191c22',
    gridMain: '#383f4d',
    gridSub: '#252a34',
    isLight: false,
  },
  {
    id: 'light',
    swatch: '#e8ecf2',
    sceneBg: '#e4e8ef',
    gridMain: '#9aa4b4',
    gridSub: '#cbd2dc',
    isLight: true,
  },
  {
    id: 'ocean',
    swatch: '#0d4f73',
    sceneBg: '#0c1c2c',
    gridMain: '#23597d',
    gridSub: '#14304a',
    isLight: false,
  },
  {
    id: 'sunset',
    swatch: '#a8434f',
    sceneBg: '#22151c',
    gridMain: '#633845',
    gridSub: '#38202b',
    isLight: false,
  },
  {
    id: 'forest',
    swatch: '#266149',
    sceneBg: '#11201a',
    gridMain: '#2e5c47',
    gridSub: '#1b362a',
    isLight: false,
  },
];

export interface I18nStrings {
  brandShort: string;
  brandFull: string;
  modeSculpt: string;
  modeMask: string;
  modeClip: string;
  modeTexture: string;
  install: string;
  export: string;
  newBtn: string;
  importBtn: string;
  subdivideBtn: string;
  optimizeBtn: string;
  optimizeTitle: string;
  keep: string;
  preserveMask: string;
  applyOptimize: string;
  hideControls: string;
  showControls: string;
  controlsTitle: string;
  symmetry: string;
  size: string;
  strength: string;
  opacity: string;
  add: string;
  carve: string;
  falloff: string;
  tools: string;
  actions: string;
  invert: string;
  clear: string;
  fill: string;
  blur: string;
  sharpen: string;
  maskCreases: string;
  maskBase: string;
  raiseRelief: string;
  showMask: string;
  hideMask: string;
  planeVisible: string;
  showPlane: string;
  cutawayPreview: string;
  axis: string;
  flipSide: string;
  offset: string;
  applySlice: string;
  materials: string;
  lighting: string;
  paint: string;
  bumpGrain: string;
  depth: string;
  imageMap: string;
  smooth: string;
  view: string;
  theme: string;
  language: string;
  tris: string;
  masked: string;
  noSym: string;
  sym: string;
  front: string;
  side: string;
  top: string;
  back: string;
  iso: string;
  hintSculpt: string;
  hintBoxMask: string;
  hintMask: string;
  hintClipLine: string;
  hintClipSpline: string;
  hintClipBox: string;
  hintClipPlane: string;
  hintTexture: string;
  exportTitle: string;
  fileName: string;
  scaleMultiplier: string;
  cancel: string;
  texturePng: string;
  renderShot: string;
  themes: Record<ThemeId, string>;
  brushes: Record<string, string>;
  maskTools: Record<string, string>;
  clipTools: Record<string, string>;
  lights: Record<string, string>;
  falloffs: Record<string, string>;
  primitives: Record<string, string>;
}

export const I18N: Record<LangId, I18nStrings> = {
  en: {
    brandShort: 'Forma',
    brandFull: 'Forma Sculpt',
    modeSculpt: 'Sculpt',
    modeMask: 'Mask',
    modeClip: 'Clip',
    modeTexture: 'Texture',
    install: 'Install',
    export: 'Export',
    newBtn: 'New',
    importBtn: 'Import',
    subdivideBtn: 'Subdivide',
    optimizeBtn: 'Optimize',
    optimizeTitle: 'Optimize Polygons',
    keep: 'keep',
    preserveMask: 'Preserve masked areas',
    applyOptimize: 'Apply Optimization',
    hideControls: 'Hide Controls',
    showControls: 'Controls',
    controlsTitle: 'Controls',
    symmetry: 'Symmetry',
    size: 'Size',
    strength: 'Strength',
    opacity: 'Opacity',
    add: 'Add',
    carve: 'Carve',
    falloff: 'Falloff',
    tools: 'Tools',
    actions: 'Actions',
    invert: 'Invert',
    clear: 'Clear',
    fill: 'Fill',
    blur: 'Blur',
    sharpen: 'Sharpen',
    maskCreases: 'Mask Creases',
    maskBase: 'Mask Base',
    raiseRelief: 'Raise Relief',
    showMask: 'Show Mask',
    hideMask: 'Hide Mask',
    planeVisible: 'Plane On',
    showPlane: 'Show Plane',
    cutawayPreview: 'Cutaway',
    axis: 'Axis',
    flipSide: 'Flip Side',
    offset: 'Offset',
    applySlice: 'Apply Slice',
    materials: 'Materials',
    lighting: 'Lighting',
    paint: 'Paint',
    bumpGrain: 'Surface Grain',
    depth: 'Depth',
    imageMap: 'Image Map',
    smooth: 'Smooth',
    view: 'View',
    theme: 'Theme',
    language: 'Language',
    tris: 'tris',
    masked: 'masked',
    noSym: 'No Sym',
    sym: 'Sym',
    front: 'Front',
    side: 'Side',
    top: 'Top',
    back: 'Back',
    iso: 'Iso',
    hintSculpt: 'Drag mesh to sculpt · Shift smooth · Alt carve · Drag sky to orbit',
    hintBoxMask: 'Drag rectangle to mask · Alt drag to clear region',
    hintMask: 'Paint mask to protect vertices · Alt drag to erase',
    hintClipLine: 'Drag a straight line to cut off & cap · Alt flips side',
    hintClipSpline: 'Draw a smooth spline curve to cut off · Alt flips side',
    hintClipBox: 'Drag a rectangle to cut out & remove geometry',
    hintClipPlane: 'Position plane and click Apply Slice to cut off part',
    hintTexture: 'Paint color on unmasked areas · Pick material & bump grain',
    exportTitle: 'Export 3D Model',
    fileName: 'File name',
    scaleMultiplier: 'Scale multiplier',
    cancel: 'Cancel',
    texturePng: 'Texture PNG',
    renderShot: 'Render Shot',
    themes: {
      dark: 'Dark',
      light: 'Light',
      ocean: 'Ocean',
      sunset: 'Sunset',
      forest: 'Forest',
    },
    brushes: {
      draw: 'Draw',
      clay: 'Clay',
      smooth: 'Smooth',
      inflate: 'Inflate',
      pinch: 'Pinch',
      crease: 'Crease',
      flatten: 'Flatten',
      grab: 'Grab',
    },
    maskTools: {
      maskBrush: 'Paint Mask',
      unmaskBrush: 'Erase Mask',
      boxMask: 'Box Mask',
    },
    clipTools: {
      clipLine: 'Flat Slice',
      clipSpline: 'Spline Slice',
      clipBox: 'Trim Box',
      clipPlane: 'Slice Plane',
    },
    lights: {
      studio: 'Studio',
      warm: 'Warm',
      cool: 'Cool',
      dramatic: 'Dramatic',
    },
    falloffs: {
      smooth: 'Smooth',
      sphere: 'Dome',
      sharp: 'Sharp',
      flat: 'Flat',
    },
    primitives: {
      bust: 'Classical Bust',
      sphere: 'Clay Sphere',
      cube: 'Sculpt Block',
      flatCube: 'Plain Cube',
      torus: 'Torus Ring',
      cylinder: 'Cylinder',
      icosahedron: 'Low-Poly Core',
    },
  },
  tr: {
    brandShort: 'Forma',
    brandFull: 'Forma Sculpt',
    modeSculpt: 'Heykel',
    modeMask: 'Maske',
    modeClip: 'Kes',
    modeTexture: 'Doku',
    install: 'Yükle',
    export: 'Dışa Aktar',
    newBtn: 'Yeni',
    importBtn: 'İçe Aktar',
    subdivideBtn: 'Böl',
    optimizeBtn: 'Optimize Et',
    optimizeTitle: 'Poligon Optimize Et',
    keep: 'koru',
    preserveMask: 'Maskeli alanları koru',
    applyOptimize: 'Optimizasyonu Uygula',
    hideControls: 'Gizle',
    showControls: 'Kontroller',
    controlsTitle: 'Kontroller',
    symmetry: 'Simetri',
    size: 'Boyut',
    strength: 'Güç',
    opacity: 'Opaklık',
    add: 'Ekle',
    carve: 'Oy',
    falloff: 'Yumuşaklık',
    tools: 'Araçlar',
    actions: 'İşlemler',
    invert: 'Ters Çevir',
    clear: 'Temizle',
    fill: 'Doldur',
    blur: 'Bulanık',
    sharpen: 'Keskinleştir',
    maskCreases: 'Kıvrımları Maskele',
    maskBase: 'Tabanı Maskele',
    raiseRelief: 'Kabart',
    showMask: 'Maskeyi Göster',
    hideMask: 'Maskeyi Gizle',
    planeVisible: 'Düzlem Açık',
    showPlane: 'Düzlem Göster',
    cutawayPreview: 'Kesit Önizle',
    axis: 'Eksen',
    flipSide: 'Yönü Çevir',
    offset: 'Konum',
    applySlice: 'Kes ve Kopar',
    materials: 'Malzemeler',
    lighting: 'Işık',
    paint: 'Boya',
    bumpGrain: 'Yüzey Dokusu',
    depth: 'Derinlik',
    imageMap: 'Görsel Doku',
    smooth: 'Yumuşat',
    view: 'Görünüm',
    theme: 'Tema',
    language: 'Dil',
    tris: 'üçgen',
    masked: 'maskeli',
    noSym: 'Simetri Yok',
    sym: 'Sim',
    front: 'Ön',
    side: 'Yan',
    top: 'Üst',
    back: 'Arka',
    iso: 'İzo',
    hintSculpt: 'Şekillendirmek için sürükle · Shift yumuşat · Alt oy · Boşlukta çevir',
    hintBoxMask: 'Maskelemek için kutu çiz · Alt ile temizle',
    hintMask: 'Korumak için maske boya · Alt ile sil',
    hintClipLine: 'Düz kesip koparmak için çizgi çek · Alt yönü çevirir',
    hintClipSpline: 'Eğri kesip koparmak için spline çiz · Alt yönü çevirir',
    hintClipBox: 'Bölgeyi kesip atmak için dikdörtgen çiz',
    hintClipPlane: 'Düzlemi hizala ve Kes ve Kopar düğmesine tıkla',
    hintTexture: 'Maskesiz alanı boya · Malzeme ve yüzey dokusu seç',
    exportTitle: '3D Modeli Dışa Aktar',
    fileName: 'Dosya adı',
    scaleMultiplier: 'Ölçek çarpanı',
    cancel: 'İptal',
    texturePng: 'Doku PNG',
    renderShot: 'Görsel Al',
    themes: {
      dark: 'Koyu',
      light: 'Açık',
      ocean: 'Okyanus',
      sunset: 'Günbatımı',
      forest: 'Orman',
    },
    brushes: {
      draw: 'Çiz',
      clay: 'Kil',
      smooth: 'Yumuşat',
      inflate: 'Şişir',
      pinch: 'Sıkıştır',
      crease: 'Oyuk',
      flatten: 'Düzleştir',
      grab: 'Çek',
    },
    maskTools: {
      maskBrush: 'Maske Boya',
      unmaskBrush: 'Maske Sil',
      boxMask: 'Kutu Maske',
    },
    clipTools: {
      clipLine: 'Düz Kes',
      clipSpline: 'Spline Kes',
      clipBox: 'Kutu Kes',
      clipPlane: 'Kesit Düzlemi',
    },
    lights: {
      studio: 'Stüdyo',
      warm: 'Sıcak',
      cool: 'Soğuk',
      dramatic: 'Dramatik',
    },
    falloffs: {
      smooth: 'Yumuşak',
      sphere: 'Kubbe',
      sharp: 'Keskin',
      flat: 'Düz',
    },
    primitives: {
      bust: 'Klasik Büst',
      sphere: 'Kil Küre',
      cube: 'Yumuşak Blok',
      flatCube: 'Düz Küp',
      torus: 'Halka',
      cylinder: 'Silindir',
      icosahedron: 'Düşük Poligon',
    },
  },
};
