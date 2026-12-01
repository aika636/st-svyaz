export const EMOJI = Array.from(new Intl.Segmenter('ru', { granularity: 'grapheme' }).segment(
    '😀😁😂🤣😊😇🙂😉😍🥰😘😋😎🤩🥳😏😒😞😔😢😭😤😡🤬😱😨😰😅😬🙄😴🤔🤗🤭😮😳🥺😌😜🤪😈' +
    '👍👎👌✌️🤞🙏👏🙌💪🤝👋🤙👀💋❤️🧡💛💚💙💜🖤💔💕💖🔥✨🎉🎁🌹☀️🌙⭐☕🍕🍷🙈😻🥹🤍',
), s => s.segment);
