package browsercdp

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"runtime"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	maxLiveTextBytes = 16 << 10
	maxLiveKeyLength = 64
	maxWheelDelta    = 2000

	multiClickWindow   = 500 * time.Millisecond
	multiClickDistance = 5
)

var errInvalidInput = errors.New("browser input is invalid")

type liveInput struct {
	Kind      string   `json:"kind"`
	Phase     string   `json:"phase"`
	X         *float64 `json:"x"`
	Y         *float64 `json:"y"`
	Button    string   `json:"button"`
	DeltaX    float64  `json:"deltaX"`
	DeltaY    float64  `json:"deltaY"`
	Key       string   `json:"key"`
	Code      string   `json:"code"`
	Value     string   `json:"value"`
	Cut       bool     `json:"cut"`
	Modifiers []string `json:"modifiers"`
}

// pointerState turns separate presses into drags and double clicks.
type pointerState struct {
	buttons int
	clicks  int
	lastAt  time.Time
	lastX   float64
	lastY   float64
}

var mouseButtons = map[string]int{"left": 1, "right": 2, "middle": 4}

func (ls *liveStream) input(ctx context.Context, raw []byte) error {
	var in liveInput
	if err := json.Unmarshal(raw, &in); err != nil {
		return err
	}
	ls.mu.Lock()
	cast := ls.cast
	ls.mu.Unlock()
	if cast == nil {
		return nil
	}
	switch in.Kind {
	case "pointer":
		params, err := ls.pointerParams(in, cast.viewport, time.Now())
		if err != nil {
			return err
		}
		return ls.notify(ctx, "Input.dispatchMouseEvent", params)
	case "wheel":
		params, err := wheelParams(in, cast.viewport)
		if err != nil {
			return err
		}
		return ls.notify(ctx, "Input.dispatchMouseEvent", params)
	case "key":
		mods := modifierMask(in.Modifiers)
		if in.Key == "" || len(in.Key) > maxLiveKeyLength || len(in.Code) > maxLiveKeyLength {
			return errInvalidInput
		}
		return ls.notify(ctx, "Input.dispatchKeyEvent", keyEventParams(in.Key, in.Code, mods, in.Phase != "up"))
	case "text":
		if len(in.Value) > maxLiveTextBytes {
			return errInvalidInput
		}
		return ls.notify(ctx, "Input.insertText", map[string]any{"text": in.Value})
	case "copy":
		go ls.copySelection(cast, in.Cut) //nolint:gosec // Bounded by its own timeout; input must not wait for it.
		return nil
	}
	return errInvalidInput
}

// pointerParams maps a position given as a fraction of the page to page pixels.
func (ls *liveStream) pointerParams(in liveInput, vp viewport, now time.Time) (map[string]any, error) {
	x, y, ok := pagePoint(in, vp)
	if !ok {
		return nil, errInvalidInput
	}
	button := in.Button
	if button == "" {
		button = "left"
	}
	mask, ok := mouseButtons[button]
	if !ok {
		return nil, errInvalidInput
	}
	params := map[string]any{"x": x, "y": y, "modifiers": modifierMask(in.Modifiers)}

	ls.mu.Lock()
	defer ls.mu.Unlock()
	p := &ls.pointer
	switch in.Phase {
	case "down":
		if now.Sub(p.lastAt) <= multiClickWindow && math.Hypot(x-p.lastX, y-p.lastY) <= multiClickDistance && p.clicks < 3 {
			p.clicks++
		} else {
			p.clicks = 1
		}
		p.lastAt, p.lastX, p.lastY = now, x, y
		p.buttons |= mask
		params["type"], params["button"], params["clickCount"] = "mousePressed", button, p.clicks
	case "up":
		p.buttons &^= mask
		params["type"], params["button"], params["clickCount"] = "mouseReleased", button, max(p.clicks, 1)
	case "move":
		params["type"], params["button"] = "mouseMoved", "none"
		for name, held := range mouseButtons {
			if p.buttons&held != 0 {
				params["button"] = name
			}
		}
	default:
		return nil, errInvalidInput
	}
	params["buttons"] = p.buttons
	return params, nil
}

func pagePoint(in liveInput, vp viewport) (x, y float64, ok bool) {
	if in.X == nil || in.Y == nil || !(*in.X >= 0 && *in.X <= 1 && *in.Y >= 0 && *in.Y <= 1) {
		return 0, 0, false
	}
	return *in.X * float64(vp.width-1), *in.Y * float64(vp.height-1), true
}

// wheelParams flips the sign: viewers send Electron wheel deltas, where a
// positive Y scrolls up, and CDP wants the opposite.
func wheelParams(in liveInput, vp viewport) (map[string]any, error) {
	x, y, ok := pagePoint(in, vp)
	if !ok {
		x, y = float64(vp.width)/2, float64(vp.height)/2
	}
	clamp := func(v float64) float64 { return min(max(v, -maxWheelDelta), maxWheelDelta) }
	if math.IsNaN(in.DeltaX) || math.IsNaN(in.DeltaY) {
		return nil, errInvalidInput
	}
	return map[string]any{
		"type":      "mouseWheel",
		"x":         x,
		"y":         y,
		"deltaX":    -clamp(in.DeltaX),
		"deltaY":    -clamp(in.DeltaY),
		"modifiers": modifierMask(in.Modifiers),
	}, nil
}

const selectionScript = `(() => {
	const el = document.activeElement;
	if (el && typeof el.selectionStart === "number" && typeof el.value === "string") {
		return el.type === "password" ? "" : el.value.slice(el.selectionStart, el.selectionEnd);
	}
	return String(window.getSelection() || "");
})()`

// copySelection sends the selected text to viewers, because a headless Chrome
// keeps its own clipboard and never touches the computer's.
func (ls *liveStream) copySelection(cast *screencast, cut bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// Scripts can overtake queued input. A harmless key release, once answered,
	// proves the page has handled everything typed before the copy.
	if err := cast.inst.Client().Call(ctx, cast.cdpSessionID, "Input.dispatchKeyEvent", keyEventParams("Shift", "", 0, false), nil); err != nil {
		return
	}
	value, err := evalJSON(ctx, cast.inst.Client(), cast.cdpSessionID, selectionScript)
	text, _ := value.(string)
	if err != nil || text == "" {
		return
	}
	ls.publish("clipboard", map[string]string{"text": text})
	if cut {
		for _, down := range []bool{true, false} {
			_ = ls.notify(ctx, "Input.dispatchKeyEvent", keyEventParams("Backspace", "", 0, down))
		}
	}
}

const (
	modAlt = 1 << iota
	modControl
	modMeta
	modShift
)

func modifierMask(names []string) int {
	mask := 0
	for _, name := range names {
		switch strings.ToLower(strings.TrimSpace(name)) {
		case "alt", "option":
			mask |= modAlt
		case "control", "ctrl":
			mask |= modControl
		case "meta", "cmd", "command":
			mask |= modMeta
		case "shift":
			mask |= modShift
		}
	}
	return mask
}

var namedKeyCodes = map[string]int{
	"Backspace": 8, "Tab": 9, "Enter": 13, "Shift": 16, "Control": 17, "Alt": 18, "CapsLock": 20, "Escape": 27,
	"PageUp": 33, "PageDown": 34, "End": 35, "Home": 36, "ArrowLeft": 37, "ArrowUp": 38, "ArrowRight": 39, "ArrowDown": 40,
	"Insert": 45, "Delete": 46, "Meta": 91,
	"F1": 112, "F2": 113, "F3": 114, "F4": 115, "F5": 116, "F6": 117, "F7": 118, "F8": 119, "F9": 120, "F10": 121, "F11": 122, "F12": 123,
}

var punctuationKeyCodes = map[string]int{
	"Space": 32, "Semicolon": 186, "Equal": 187, "Comma": 188, "Minus": 189, "Period": 190, "Slash": 191,
	"Backquote": 192, "BracketLeft": 219, "Backslash": 220, "BracketRight": 221, "Quote": 222,
}

// keyEventParams fills in the key code and text Chrome needs: without them a
// page sees the event, but Enter, Backspace and the arrows do nothing.
func keyEventParams(key, code string, mods int, down bool) map[string]any {
	vkey := namedKeyCodes[key]
	text := ""
	if key == "Enter" {
		text = "\r"
	}
	if utf8.RuneCountInString(key) == 1 {
		r, _ := utf8.DecodeRuneInString(key)
		upper := unicode.ToUpper(r)
		switch {
		case strings.HasPrefix(code, "Key") && len(code) == 4, strings.HasPrefix(code, "Digit") && len(code) == 6:
			vkey = int(code[len(code)-1])
		case punctuationKeyCodes[code] != 0:
			vkey = punctuationKeyCodes[code]
		case r == ' ':
			vkey, code = 32, "Space"
		case upper >= 'A' && upper <= 'Z':
			vkey, code = int(upper), "Key"+string(upper)
		case r >= '0' && r <= '9':
			vkey, code = int(r), "Digit"+key
		}
		if mods&(modControl|modMeta) == 0 {
			text = key
		}
	} else if code == "" {
		code = key
	}
	params := map[string]any{"key": key, "code": code, "modifiers": mods, "windowsVirtualKeyCode": vkey}
	switch {
	case !down:
		params["type"] = "keyUp"
		return params
	case text != "":
		params["type"] = "keyDown"
		params["text"] = text
	default:
		params["type"] = "rawKeyDown"
	}
	if commands := macEditingCommands(key, mods); runtime.GOOS == "darwin" && commands != nil {
		params["commands"] = commands
	}
	return params
}

// macEditingCommands names the edit behind a Mac shortcut. AppKit normally does
// this translation, and a headless page has no AppKit window to do it.
func macEditingCommands(key string, mods int) []string {
	shifted := func(plain, selecting string) []string {
		if mods&modShift != 0 {
			return []string{selecting}
		}
		return []string{plain}
	}
	switch mods &^ modShift {
	case modMeta:
		switch strings.ToLower(key) {
		case "a":
			return []string{"selectAll"}
		case "z":
			return shifted("undo", "redo")
		case "arrowleft":
			return shifted("moveToLeftEndOfLine", "moveToLeftEndOfLineAndModifySelection")
		case "arrowright":
			return shifted("moveToRightEndOfLine", "moveToRightEndOfLineAndModifySelection")
		case "arrowup":
			return shifted("moveToBeginningOfDocument", "moveToBeginningOfDocumentAndModifySelection")
		case "arrowdown":
			return shifted("moveToEndOfDocument", "moveToEndOfDocumentAndModifySelection")
		case "backspace":
			return []string{"deleteToBeginningOfLine"}
		}
	case modAlt:
		switch key {
		case "ArrowLeft":
			return shifted("moveWordLeft", "moveWordLeftAndModifySelection")
		case "ArrowRight":
			return shifted("moveWordRight", "moveWordRightAndModifySelection")
		case "Backspace":
			return []string{"deleteWordBackward"}
		}
	}
	return nil
}
