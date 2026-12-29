/* A small pixel landscape. Redraw only on resize, independently of the audio loop. */
(() => {
  const canvas = document.querySelector('#skyline');
  const g = canvas.getContext('2d');
  function draw() {
    const h = 88, w = Math.max(175, Math.round(h * canvas.clientWidth / canvas.clientHeight));
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    const random = Composer.mulberry32(231);
    const int = n => Math.floor(random() * n);
    const rect = (x,y,width,height,color) => {
      g.fillStyle = color;
      g.fillRect(Math.floor(x),Math.floor(y),width,height);
    };
    const gradient = (top, bottom, ...colors) => {
      const fill = g.createLinearGradient(0, top, 0, bottom);
      colors.forEach((c,i) => fill.addColorStop(i / (colors.length - 1), c));
      return fill;
    };
    const sun = Math.round(w * .744);
    rect(0,0,w,h,gradient(0,69,'#241952','#5733a4','#ab4bbc','#ff797e','#ffbd85'));
    const glow = g.createRadialGradient(sun,41,10,sun,41,104);
    glow.addColorStop(0,'#ffb25ccc');
    glow.addColorStop(1,'#ed5e8400');
    rect(0,0,w,h,glow);
    for (let i=0; i<w*.32; i++) {
      const x=int(w), y=int(37);
      rect(x,y,1,1,'#ffcdecaa');
      if (i%13===0) {
        rect(x-1,y,3,1,'#ffcdecbb');
        rect(x,y-1,1,3,'#fffada');
      }
    }
    const disc = gradient(15,66,'#fffee0','#ffdd87','#ff9165','#ff4976');
    for (let y=-24; y<=24; y++) {
      if (y>0 && (y%5===0 || (y>12 && y%5===1))) continue;
      const r=Math.round(Math.sqrt(24*24-y*y));
      rect(sun-r,40+y,2*r+1,1,disc);
    }
    // Long stepped clouds across the horizon.
    for (let i=0; i<w/13; i++) {
      const x=int(w), y=19+int(37), length=8+int(30);
      if (Math.abs(x-sun)<35 && y<41) continue;
      rect(x,y,length,1,'#ffacac99');
      rect(x+5,y-2,length>>1,2,'#ff92af80');
      rect(x-4,y+2,8,1,'#ffc89099');
    }
    for (let layer=0; layer<3; layer++) {
      let ridge = 0;
      const fill = ['#9e4598','#68378e','#402572'][layer];
      for (let x=0;x<w;x++) {
        ridge = ridge*.96+(int(3)-1)*1.1;
        const distance=Math.min(1,Math.abs(x-sun)/70);
        const profile=Math.abs(Math.sin(x*.056+layer*7)) + .6*Math.sin(x*.12);
        const y = Math.floor(59+layer*4+ridge-(9+7*profile)*distance);
        rect(x,y,1,h-y,fill);
        if (!int(4)) rect(x,y,1,1,'#ed8aaa88');
      }
    }
    // Distant city, then a reflected strip of water in the middle.
    for (let x=0; x<w; x+=2+int(4)) {
      const y = 71-int(11);
      rect(x,y,2+int(5),15,'#352164');
      for (let j=y+1; j<70; j+=3) if (int(2)) rect(x+1,j,1,1,'#ff998c');
    }
    rect(0,71,w,h-71,gradient(71,h,'#8e449d','#482677','#201e4a'));
    for (let i=0; i<270; i++) {
      const x = sun+int(146)-73, y=71+int(17);
      rect(x,y,1+int(9),1,Math.abs(x-sun)<int(32) ? '#ffb484b0' : '#f8819180');
    }
    // Silhouettes with roof decks, neon signs, antennas and tiny lit windows.
    for (let layer=0; layer<2; layer++) {
      const side = layer ? '#100f28' : '#25174a';
      for (let x=w; x>-16;) {
        const size=6+int(11), d=Math.abs(x-sun);
        x -= size;
        if (d < 49 + layer*22 || (x<sun && d<98 && layer)) continue;
        const y = Math.max(18, 83 - Math.min(42,Math.floor((d-28)*.43))*random()-layer*7) | 0;
        rect(x,y,size-1,h-y,side);
        rect(x+2,y-2,size>>1,3,side);
        rect(x,y,1,h-y,layer ? '#312059' : '#633589');
        if (int(3)===0) {
          const antenna=6+int(14);
          rect(x+4,y-antenna,1,antenna,side);
          rect(x+4,y-antenna,1,1,'#ff807d');
          rect(x+3,y-antenna-1,3,3,'#ff726d36');
        }
        const lights=['#ffc090','#d868c6','#a68afc','#67dfec'][int(4)];
        for (let l=x+2;l<x+size-2;l+=3) for (let j=y+3;j<h;j+=3) {
          if (!int(4)) rect(l,j,1+int(2),1,lights);
        }
        if (!int(4)) rect(x+1,y+1,size-3,1,lights);
      }
    }
  }
  new ResizeObserver(draw).observe(canvas);
  draw();
})();
