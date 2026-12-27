/** The icon's S. It starts as a whole circle, a cut runs through, and the halves slide apart, once, when it first shows (.mark in app.css). */
export const Mark = () => (
  <svg className="mark" viewBox="0 0 56 56" aria-hidden="true"><g transform="translate(-22 -22)"><g className="m-turn"><g transform="rotate(-45 50 50)">
    <path className="m-a" d={HALF} /><g className="m-b"><path transform="rotate(180 50 50)" d={HALF} /></g>
    <path className="m-cut" d="M23.23 46.5A27 27 0 0 0 23.23 53.5H76.77A27 27 0 0 0 76.77 46.5Z" />
  </g></g></g></svg>
)
const HALF = 'M23.09 47.75A27 27 0 0 1 76.9 47.75Z'
