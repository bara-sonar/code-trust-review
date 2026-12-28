/** The page without its executable scripts, which contain the HTML templates used to redraw it. */
export function markup(html: string): string {
  return html.replace(/<script>.*?<\/script>/gs, "");
}
