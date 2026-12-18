const audio = document.querySelector('audio')
const player = document.querySelector('.player')
const button = player.querySelector('button')
const slider = player.querySelector('input')
const bars = player.querySelectorAll('i')
const time = player.querySelector('output')
const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')

function update() {
  if (!Number.isFinite(audio.duration) || !audio.duration) return
  const fraction = audio.currentTime / audio.duration
  slider.value = Math.round(1000 * fraction)
  slider.setAttribute('aria-valuetext', clock(audio.currentTime) + ' of ' + clock(audio.duration))
  time.textContent = clock(audio.currentTime || audio.duration)
  bars.forEach((bar, i) => bar.classList.toggle('played', i / bars.length < fraction))
}
function toggle() {
  button.setAttribute('aria-label', audio.paused ? 'Play beat' : 'Pause beat')
  button.querySelectorAll('path').forEach((path, i) => path.toggleAttribute('hidden', i === Number(audio.paused)))
}
function fallback() {
  player.hidden = true
  audio.controls = true
}
function ready() {
  if (bars.length && Number.isFinite(audio.duration) && audio.duration > 0) {
    player.hidden = false
    audio.controls = false
    update()
  }
}
audio.addEventListener('loadedmetadata', ready)
audio.addEventListener('error', fallback)
audio.addEventListener('timeupdate', update)
audio.addEventListener('play', toggle)
audio.addEventListener('pause', toggle)
button.addEventListener('click', () => audio.paused ? audio.play().catch(fallback) : audio.pause())
slider.addEventListener('input', () => {
  audio.currentTime = audio.duration * slider.value / 1000
  update()
})
ready()
