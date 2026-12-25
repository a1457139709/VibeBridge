export function createTitleParser(onTitle: (title: string) => void) {
  let state: 'text' | 'escape' | 'command' | 'title' | 'ignore' = 'text';
  let command = '',
    title = '',
    ending = false;
  const endSequence = () => {
    if (state === 'title') onTitle(title);
    state = 'text';
    title = '';
  };
  return (chunk: string) => {
    for (const character of chunk) {
      if (ending) {
        ending = false;
        if (character === '\\') {
          endSequence();
          continue;
        }
        state = 'escape';
        title = '';
      }
      if (character === '\x1b') {
        if (state === 'title' || state === 'ignore') ending = true;
        else state = 'escape';
        continue;
      }
      if (character === '\x9d') {
        state = 'command';
        command = '';
        continue;
      }
      if (state === 'text') continue;
      if (state === 'escape') {
        state = character === ']' ? 'command' : 'text';
        command = '';
      } else if (state === 'command') {
        if (character === ';') {
          state = command === '0' || command === '2' ? 'title' : 'ignore';
          title = '';
        } else if (/\d/.test(character) && command.length < 3) command += character;
        else state = 'text';
      } else if (character === '\x07' || character === '\x9c') endSequence();
      else if (state === 'title') title += character;
    }
  };
}
