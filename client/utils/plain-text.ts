/** The words of a text that may hold HTML, with its lines; the parsed document is inert: nothing of it runs or loads */
export const toPlainText = (html: string) => {
  const { body } = new DOMParser().parseFromString(html.replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, '$&\n'), 'text/html');
  body.querySelectorAll('script, style').forEach((element) => element.remove());

  return (body.textContent ?? '').trim();
};
