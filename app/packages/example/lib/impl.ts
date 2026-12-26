const separators = /[^\p{L}\p{N}]+/u;

export const splitIntoWords = (text: string) => text.split(separators).filter(word => word !== '');
