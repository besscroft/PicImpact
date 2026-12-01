export function createPreviewRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false });
  if (!gl) throw new Error("WebGL unavailable");
  const dispose = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  try {
    const makeShader = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error("Shader compilation failed");
      return shader;
    };
    const program = gl.createProgram()!;
    const vertex = makeShader(gl.VERTEX_SHADER, `
      attribute vec2 position;
      uniform vec2 size;
      uniform vec2 offset;
      varying vec2 texCoord;
      void main() {
        texCoord = vec2((position.x + 1.0) / 2.0, (1.0 - position.y) / 2.0);
        gl_Position = vec4(position * size + offset, 0.0, 1.0);
      }
    `);
    const fragment = makeShader(gl.FRAGMENT_SHADER, `
      precision mediump float;
      uniform sampler2D photo;
      varying vec2 texCoord;
      void main() { gl_FragColor = texture2D(photo, texCoord); }
    `);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("Shader link failed");
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.useProgram(program);

    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const size = gl.getUniformLocation(program, "size");
    const offset = gl.getUniformLocation(program, "offset");

    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const edge = Math.min(8192, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)));
    const ratio = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight),
      Math.sqrt(32_000_000 / (image.naturalWidth * image.naturalHeight)));
    let bitmap: TexImageSource = image;
    if (ratio < 1) {
      const resized = document.createElement("canvas");
      resized.width = Math.max(1, Math.floor(image.naturalWidth * ratio));
      resized.height = Math.max(1, Math.floor(image.naturalHeight * ratio));
      const context = resized.getContext("2d");
      if (!context) throw new Error("Could not resize photo");
      context.drawImage(image, 0, 0, resized.width, resized.height);
      bitmap = resized;
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    if (bitmap instanceof HTMLCanvasElement) bitmap.width = bitmap.height = 0;
    if (gl.getError() !== gl.NO_ERROR) throw new Error("Texture upload failed");

    return {
      draw(width: number, height: number, imageWidth: number, imageHeight: number, left: number, top: number) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(height * dpr);
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
          canvas.width = pixelWidth;
          canvas.height = pixelHeight;
        }
        gl.viewport(0, 0, pixelWidth, pixelHeight);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(size, imageWidth / width, imageHeight / height);
        gl.uniform2f(offset, 2 * left / width, -2 * top / height);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      dispose() {
        gl.deleteTexture(texture);
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        dispose();
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
