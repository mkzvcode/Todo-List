import path from 'node:path';
import { fileURLToPath } from 'node:url';
import HtmlWebpackPlugin from 'html-webpack-plugin';
const root = path.dirname(fileURLToPath(import.meta.url));
export default { entry: './design/index.js', output: { path: path.resolve(root, 'dist'), filename: 'app.[contenthash].js', clean: true }, module: { rules: [{ test: /\.css$/i, use: ['style-loader', 'css-loader'] }, { test: /\.png$/i, type: 'asset/resource' }] }, plugins: [new HtmlWebpackPlugin({ template: './design/index.html' })], devServer: { port: 8080, open: false } };
