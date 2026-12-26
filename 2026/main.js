import '@fontsource/anton/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './style.css'
import orion from './public/orion.webp?url'
import * as THREE from 'three'

const $ = s => document.querySelector(s)
const holder=$('#sky'), main=$('main')
const motion=!matchMedia('(prefers-reduced-motion: reduce)').matches
const base=new THREE.Vector2(), span=new THREE.Vector2()
const low=new THREE.Vector2(), high=new THREE.Vector2()
const pointer=new THREE.Vector2(), velocity=new THREE.Vector2()
const pan=new THREE.Vector2(), target=new THREE.Vector2()
let start

// Store the camera center and velocity in normalized photo coordinates.
function framePhoto(){
  const aspect=innerWidth/innerHeight
  const mobile=1-THREE.MathUtils.smoothstep(aspect,.75,1.2)
  span.set(.64*Math.min(1,aspect),.612*Math.min(1,1/aspect))
  low.copy(span).multiplyScalar(.5).addScalar(.004)
  high.set(1,1).sub(low)
  base.set(.52-span.x*(.235-.005*mobile),.496+span.y*(.04+.213*mobile)).clamp(low,high)
  if(!main.classList.contains('exploring'))target.copy(base)
  target.clamp(low,high)
  pan.copy(target)
  velocity.set(0,0)
}
framePhoto()
window.addEventListener('resize',framePhoto)

function resetView(){
  start=null
  velocity.set(0,0)
  pointer.set(0,0)
  main.classList.remove('exploring')
  $('#reset').hidden=true
  target.copy(base)
  invalidate()
}
$('#reset').onclick=resetView

function advance(now,dt){
  const exploring=main.classList.contains('exploring')
  if(!exploring){
    target.copy(base)
    if(motion){
      target.x+=pointer.x*.006
      target.y-=pointer.y*.006
    }
  }else if(!start && motion){
    // Integrate exponential friction independently of the display refresh rate.
    const decay=Math.exp(-dt*6.8)
    target.addScaledVector(velocity,(1-decay)/6.8)
    velocity.multiplyScalar(decay)
    for(const axis of ['x','y']){
      // Keep a small outer strip accessible while dragging. At rest, ease
      // inward along the affected axis only, leaving the other free to coast.
      const inset=span[axis]*.044
      const edge=THREE.MathUtils.clamp(target[axis],low[axis]+inset,high[axis]-inset)
      if(edge!==target[axis]){
        if(target[axis]<=low[axis] || target[axis]>=high[axis])velocity[axis]=0
        target[axis]=THREE.MathUtils.lerp(THREE.MathUtils.clamp(target[axis],low[axis],high[axis]),edge,1-Math.exp(-5*dt))
      }
    }
  }
  target.clamp(low,high)
  if(motion)pan.lerp(target,1-Math.exp(-dt*(exploring?15:6)))
  else pan.copy(target)
  return exploring
}

function renderSky(){
  const renderer=new THREE.WebGLRenderer({powerPreference:'low-power'})
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(55,1,.1,12)
  camera.position.z=4
  const loader=new THREE.TextureLoader()
  const photo=loader.load(orion, invalidate)
  const u={photo:{value:photo},aspect:{value:1},photoUV:{value:new THREE.Matrix3()},explore:{value:0},time:{value:0}}
  const bg=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:u,depthWrite:false,depthTest:false,
    vertexShader:`varying vec2 coord;
      void main(){ coord=vec2(uv.x,1.-uv.y);gl_Position=vec4(position.xy,1.,1.); }`,
    fragmentShader:`varying vec2 coord;
    uniform sampler2D photo;
    uniform float aspect,explore;
    uniform mat3 photoUV;
    void main(){
      float mobile=1.-smoothstep(.75,1.2,aspect);
      vec2 uv=(photoUV*vec3(coord,1.)).xy;
      vec3 c=texture2D(photo,vec2(uv.x,1.-uv.y)).rgb;
      c=pow(c,vec3(.88))*vec3(1.14,1.08,1.15);
      float light=smoothstep(.13,.8,coord.x+.1*(.5-coord.y));
      light=mix(light, smoothstep(.105,.225,abs(coord.y-.486)),mobile);
      c*=mix(.19,1.,mix(light,1.,explore));
      gl_FragColor=vec4(c+vec3(.012,.015,.033),1.);
    }`
  }))
  bg.frustumCulled=false
  scene.add(bg)
  const points=new THREE.BufferGeometry(), positions=[]
  for(let i=0;i<3900;i++)positions.push((Math.random()-.5)*16,(Math.random()-.5)*7,Math.random()*4.5-2)
  points.setAttribute('position',new THREE.Float32BufferAttribute(positions,3))
  const stars=new THREE.Points(points,new THREE.ShaderMaterial({
    uniforms:{time:u.time,ratio:{value:Math.min(2,devicePixelRatio)}},
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:`uniform float time,ratio; varying float glow;
    void main(){
      vec4 pos=modelViewMatrix*vec4(position,1.);
      float seed=fract(position.x*333.);
      glow=(.26+.56*seed)*(.8+.2*sin(time*1.3+position.y*335.));
      gl_PointSize=ratio*(1.3+3.*pow(seed,10.)) * 3.2/-pos.z;
      gl_Position=projectionMatrix*pos;
    }`,
    fragmentShader:`varying float glow;
    void main(){
      float d=length(gl_PointCoord-.5);
      gl_FragColor=vec4(1.,.94,.87,glow*(1.-smoothstep(.01,.5,d)));
    }`
  }))
  scene.add(stars)
  function resize(){
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.25,Math.sqrt(2100000/(innerWidth*innerHeight))))
    renderer.setSize(innerWidth,innerHeight)
    stars.material.uniforms.ratio.value=renderer.getPixelRatio()
    u.aspect.value=camera.aspect=innerWidth/innerHeight
    camera.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize',resize)
  return (now,dt,exploring)=>{
    if(!photo.image)return
    if(!renderer.domElement.parentNode)holder.append(renderer.domElement)
    u.time.value=motion?now*.001:0
    u.explore.value+=((exploring?1:0)-u.explore.value)*(motion?1-Math.exp(-dt*7):1)
    u.photoUV.value.set(span.x,0,pan.x-span.x/2,
                        0,span.y,pan.y-span.y/2,
                        0,0,1)
    camera.position.x=(pan.x-base.x)/span.x*camera.aspect*3.4
    camera.position.y=-(pan.y-base.y)/span.y*3.4
    renderer.render(scene,camera)
    return Math.abs(u.explore.value-Number(exploring))>.002
  }
}

let draw
try{draw=renderSky()}catch(error){
  console.warn('WebGL unavailable',error)
  holder.style.backgroundImage=`url(${orion})`
  draw=(_,dt,exploring)=>{
    holder.style.backgroundSize=100/span.x+'% '+100/span.y+'%'
    holder.style.backgroundPosition=(.5-pan.x/span.x)*innerWidth+'px '+(.5-pan.y/span.y)*innerHeight+'px'
    holder.style.filter=exploring?'none':'brightness(.65)'
  }
}
// Keep the last frame on screen. Only drag inertia, easing and the
// brightness transition need more frames after an input event.
let last=0, pending=false
function invalidate(){
  if(pending || document.hidden)return
  pending=true
  requestAnimationFrame(frame)
}
function frame(now){
  pending=false
  if(document.hidden)return
  const dt=Math.min(.08,(now-last)*.001)
  last=now
  const exploring=advance(now,dt)
  const fading=draw(now,dt,exploring)
  if(motion && (fading || pan.distanceToSquared(target)>1e-10 ||
      (exploring && !start && velocity.lengthSq()>1e-8))) invalidate()
}
window.addEventListener('resize',invalidate)
document.addEventListener('visibilitychange',invalidate)
invalidate()

holder.onpointerdown=e=>{
  if(!e.isPrimary || e.button!==0)return
  holder.setPointerCapture(e.pointerId)
  velocity.set(0,0)
  target.copy(pan)
  start={id:e.pointerId,x:e.clientX,y:e.clientY,time:e.timeStamp,moved:false}
}
const delta=new THREE.Vector2()
function move(e){
  if(!start){
    if(motion && !main.classList.contains('exploring')){
      pointer.set(e.clientX/innerWidth-.5,.5-e.clientY/innerHeight)
      invalidate()
    }
    return
  }
  if(e.pointerId!==start.id)return
  const dx=e.clientX-start.x, dy=e.clientY-start.y
  if((!dx && !dy) || (!start.moved && Math.hypot(dx,dy)<=5))return
  start.moved=true
  invalidate()
  main.classList.add('exploring')
  $('#reset').hidden=false
  delta.set(-dx/innerWidth,-dy/innerHeight).multiply(span)
  target.add(delta).clamp(low,high)
  const dt=Math.max(.008,(e.timeStamp-start.time)/1000)
  velocity.lerp(delta.divideScalar(dt),1-Math.exp(-dt*20)).clampLength(0,.5)
  start.x=e.clientX
  start.y=e.clientY
  start.time=e.timeStamp
}
holder.onpointermove=move
holder.onpointerup=e=>{
  if(start?.id!==e.pointerId)return
  move(e)
  // A pause before lifting means the user has already stopped.
  velocity.multiplyScalar(Math.exp(-Math.max(0,e.timeStamp-start.time-18)/40))
  start=null
  invalidate()
}
holder.onlostpointercapture=e=>{
  if(start?.id!==e.pointerId)return
  velocity.set(0,0)
  start=null
  invalidate()
}
$('#info').onclick=()=>$('dialog').showModal()
$('#close').onclick=()=>$('dialog').close()
$('dialog').onclick=e=>{if(e.target===$('dialog'))$('dialog').close()}
if(!document.fullscreenEnabled){
  $('#expand').hidden=true
  $('.divider').hidden=true
}
$('#expand').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
document.onfullscreenchange=()=>$('#expand').setAttribute('aria-label',document.fullscreenElement?'Exit fullscreen':'Enter fullscreen')

let audio,gain,playing=false
$('#sound').onclick=()=>{
  if(!audio){
    audio=new AudioContext()
    gain=audio.createGain()
    gain.gain.value=0
    gain.connect(audio.destination)
    for(const [i,hz] of [73.42,110,146.83,220.3,277.18,329.63,440].entries()){
      const voice=audio.createOscillator(), volume=audio.createGain()
      const lfo=audio.createOscillator(), amount=audio.createGain()
      voice.frequency.value=hz
      volume.gain.value=amount.gain.value=.065/(1+i*.45)
      lfo.frequency.value=.034+i*.012
      lfo.connect(amount).connect(volume.gain)
      voice.connect(volume).connect(gain)
      lfo.start()
      voice.start()
    }
  }
  audio.resume()
  playing=!playing
  gain.gain.setTargetAtTime(playing?.7:0,audio.currentTime,playing?.5:.08)
  $('#sound').setAttribute('aria-pressed',playing)
  $('#sound span:last-child').textContent=playing?'Sound on':'Sound off'
}

import './yearbook.js'
