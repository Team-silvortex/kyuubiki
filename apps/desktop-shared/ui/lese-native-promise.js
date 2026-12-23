// LeseLang 0.5.1, upstream pinned by config/leselang-test-lock.json. Flattened imports only.
/*
MIT License

Copyright (c) 2026 Seis🦊

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
/** A refused native Promise may still reject later, including one from another window. */
export function consumePromiseRejection(value) {
    if (value === null || typeof value !== "object")
        return false;
    try {
        if (!("then" in value))
            return false;
        // Use the native brand without reading the object's then getter.
        Promise.prototype.then.call(value, undefined, () => { });
        return true;
    }
    catch {
        return false;
    }
}
